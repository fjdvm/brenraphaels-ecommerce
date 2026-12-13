import { and, eq, inArray, ne, sql } from "drizzle-orm";

import { customerRefundDestinations, orderRefunds, orders, orderXenditInvoices, type RefundSource } from "@/lib/db/schema";
import { getDatabase } from "@/lib/db";
import { deliveryFeeKeptOf, refundDestinationLink, sendRefundEmail, type RefundEmailKind } from "@/lib/email/refund-emails";
import { sendOnceAndRecord } from "@/lib/email/outcomes";
import { amountDue } from "@/lib/orders/online-payment";
import { createOrderStore } from "@/lib/orders/orders";
import { XenditError, type XenditClient, type XenditRefund } from "@/lib/payments/xendit";
import { maskAccountNumber } from "@/lib/returns/refund-destination";

import { destinationFor } from "./destination-for";
import { payoutChannelFor } from "./rail";
import { completeReturnRefund } from "./return-complete";
import { createRefundStore, type Db, type Refund } from "./store";

export type RefundMailKind = RefundEmailKind;
/** Sends one refund email. Called only when a refund moves, so each kind goes once per refund. */
export type RefundMailer = (kind: RefundMailKind, refund: Refund) => Promise<void>;
export type RefundDeps = { db: Db; xendit: XenditClient | null; mail: RefundMailer };

export type IssueInput = {
  orderId: number;
  source: RefundSource;
  sourceId: string;
  amountInCentavos: number;
  approvedByName: string;
  reason: "CANCELLATION" | "REQUESTED_BY_CUSTOMER";
  /** The delivery fee left out of this refund, and why (a failed delivery the Customer caused). */
  deliveryFeeKept?: { amountInCentavos: number; reason: string };
};

export class RefundRefused extends Error {
  constructor(message: string, readonly status = 409) {
    super(message);
    this.name = "RefundRefused";
  }
}

const PAID = ["PAID", "SETTLED"];
const OVER_REFUND = "The refund is more than what is left to refund on this Order.";
export const UNCONFIRMED = "Xendit did not confirm this refund yet. Check with Xendit before doing anything else.";

/**
 * A clear refusal: Xendit answered and said no, so nothing was sent and the refund may be sent again under a new key.
 * Anything else (a timeout, no answer, a 5xx, a request still in progress, rate limiting) may have been accepted, so the
 * refund stays pending and is only ever sent again under the same key.
 */
const refused = (error: unknown) =>
  error instanceof XenditError && error.status !== undefined && error.status >= 400 && error.status < 500 && ![408, 409, 429].includes(error.status);

/** The idempotency key of the refund's current attempt: the same key always reaches the same Xendit object. */
const keyOf = (refund: Refund) => (refund.retryCount === 0 ? refund.id : `${refund.id}-r${refund.retryCount}`);

/** The real mailer: one email per refund per kind, recorded with the Order's email outcomes and retried by the job. */
export function refundMailer(db = getDatabase()): RefundMailer {
  return async (kind, refund) => {
    const recipient = await createOrderStore(db).customerEmailForOrder(refund.orderId);
    if (!recipient) return;
    const email = { orderId: refund.orderId, amountInCentavos: refund.amountInCentavos, destinationMethod: refund.destinationMethod, destinationMasked: refund.destinationMasked, reference: refund.manualReference, link: refundDestinationLink(refund.id), deliveryFeeKept: deliveryFeeKeptOf(refund) };
    try {
      await sendOnceAndRecord(refund.orderId, kind, (stable) => sendRefundEmail(kind, recipient, email, stable), db as never, refund.id);
    } catch (error) {
      console.error(`Refund email ${kind} for ${refund.id} could not be recorded`, error);
    }
  };
}

async function paidInvoiceOf(db: Db, orderId: number) {
  const [invoice] = await db.select().from(orderXenditInvoices)
    .where(and(eq(orderXenditInvoices.orderId, orderId), inArray(orderXenditInvoices.status, PAID)))
    .orderBy(sql`${orderXenditInvoices.paidAt} desc nulls last`).limit(1);
  return invoice ?? null;
}

/**
 * Locks the Order and checks that `amount` still fits in what was paid, counting every refund that is not failed
 * (except `excluding`). Run inside the transaction that then saves or moves the refund, so two refunds can never both fit.
 */
async function assertFits(tx: Db, orderId: number, amount: number, excluding?: string) {
  const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
  if (!order) throw new RefundRefused("Order not found.", 404);
  const invoice = await paidInvoiceOf(tx, orderId);
  const paid = invoice ? invoice.paidAmountInCentavos ?? invoice.amountInCentavos : amountDue(order);
  const [row] = await tx.select({ total: sql<number>`coalesce(sum(${orderRefunds.amountInCentavos}), 0)::int` }).from(orderRefunds)
    .where(and(eq(orderRefunds.orderId, orderId), ne(orderRefunds.status, "failed"), excluding ? ne(orderRefunds.id, excluding) : undefined));
  if (amount > paid - Number(row?.total ?? 0)) throw new RefundRefused(OVER_REFUND);
  return { order, invoice };
}

/** Sends the money for a refund that is now pending. Never throws: a refusal leaves it failed, no clear answer leaves it pending. */
async function send(deps: RefundDeps, refund: Refund): Promise<Refund> {
  const store = createRefundStore(deps.db);
  const fail = async (reason: string, xenditId?: string) => {
    const { changed, refund: failed } = await store.apply(refund.id, "xendit-failed", { failureReason: reason, ...(xenditId ? { xenditId } : {}) });
    if (changed) await deps.mail("refund-failed", failed);
    return failed;
  };
  if (!deps.xendit) return fail("Online payment is not set up.");
  const idempotencyKey = keyOf(refund);

  let answer: XenditRefund;
  try {
    if (refund.rail === "xendit-refund") {
      if (!refund.xenditInvoiceId) return fail("The paid invoice was not found.");
      answer = await deps.xendit.createRefund({ refundId: refund.id, invoiceId: refund.xenditInvoiceId, amountInCentavos: refund.amountInCentavos, reason: refund.source === "return" ? "REQUESTED_BY_CUSTOMER" : "CANCELLATION", idempotencyKey });
    } else {
      const [destination] = await deps.db.select().from(customerRefundDestinations).where(eq(customerRefundDestinations.customerId, refund.customerId));
      if (!destination) return fail("The Customer has not given an account.");
      const channel = payoutChannelFor(destination);
      if (!channel) return fail(`Xendit can't send to ${destination.bankName ?? "this bank"}. Refund this one manually.`);
      await store.record(refund.id, { payoutChannel: channel, destinationMethod: destination.method, destinationMasked: maskAccountNumber(destination.accountNumber) });
      answer = await deps.xendit.createPayout({
        refundId: refund.id, channelCode: channel, accountName: destination.accountName, accountNumber: destination.accountNumber,
        amountInCentavos: refund.amountInCentavos, description: `Refund for Order #${refund.orderId}`, idempotencyKey,
      });
    }
  } catch (error) {
    if (refused(error)) return fail((error as XenditError).message);
    console.error(`Refund ${refund.id} was not confirmed by Xendit; it stays pending`, error);
    return store.record(refund.id, { failureReason: UNCONFIRMED });
  }
  if (["FAILED", "CANCELLED", "REVERSED"].includes(answer.status)) return fail(answer.failureCode ?? answer.status, answer.id);
  const pending = await store.record(refund.id, { xenditId: answer.id, failureReason: null });
  if (answer.status === "SUCCEEDED") return (await settle(deps, pending, answer)).refund ?? pending;
  await deps.mail("refund-started", pending);
  return pending;
}

/**
 * Issues a refund once a person approved it. Refunds are sent by hand (owner's decision, 2026-12-13): nothing goes to
 * Xendit. The refund waits, pending, with the full account to send it to, until a Manager sends the money outside the
 * system and marks it Refunded (`recordManualRefund`). A second call for the same source returns the first refund untouched.
 */
export async function issueRefund(deps: RefundDeps, input: IssueInput): Promise<Refund> {
  if (!Number.isInteger(input.amountInCentavos) || input.amountInCentavos <= 0) throw new RefundRefused("The refund amount must be more than zero.", 400);
  const existing = await createRefundStore(deps.db).bySource(input.source, input.sourceId);
  if (existing) return existing;

  const saved = await deps.db.transaction(async (tx) => {
    const { order } = await assertFits(tx, input.orderId, input.amountInCentavos);
    const destination = await destinationFor(tx, { customerId: order.customerId, source: input.source, sourceId: input.sourceId });
    return createRefundStore(tx).insert({
      id: `ref_${crypto.randomUUID()}`,
      orderId: order.id, customerId: order.customerId, source: input.source, sourceId: input.sourceId, amountInCentavos: input.amountInCentavos,
      rail: "manual", status: "pending",
      destinationMethod: destination?.method ?? null,
      destinationMasked: destination ? maskAccountNumber(destination.accountNumber) : null,
      destinationAccountName: destination?.accountName ?? null,
      destinationAccountNumber: destination?.accountNumber ?? null,
      destinationBankName: destination?.bankName ?? null,
      destinationSource: destination?.source ?? null,
      approvedByName: input.approvedByName,
      deliveryFeeKeptInCentavos: input.deliveryFeeKept?.amountInCentavos ?? null,
      deliveryFeeKeptReason: input.deliveryFeeKept?.reason ?? null,
    });
  });
  const { created, refund } = saved;
  if (created) await deps.mail("refund-started", refund);
  return refund;
}

/** Sends a refund Xendit clearly refused again, under a new key, after checking it still fits in what was paid. */
export async function retryRefund(deps: RefundDeps, refundId: string): Promise<Refund> {
  const moved = await deps.db.transaction(async (tx) => {
    const store = createRefundStore(tx);
    const current = await store.byId(refundId);
    if (!current) throw new RefundRefused("Refund not found.", 404);
    if (current.status !== "failed") throw new RefundRefused("Only a failed refund can be sent again.");
    await assertFits(tx, current.orderId, current.amountInCentavos, current.id);
    return store.apply(refundId, "retry", { retryCount: current.retryCount + 1, failureReason: null, xenditId: null });
  });
  if (!moved.changed) throw new RefundRefused("Only a failed refund can be sent again.");
  return send(deps, moved.refund);
}

/**
 * A Manager asks Xendit about a pending refund it never confirmed. With Xendit's id, it is read back; without one, it is
 * sent again under the same key, which Xendit answers with the original refund if it was made. Never sends twice.
 */
export async function checkRefund(deps: RefundDeps, refundId: string): Promise<Refund> {
  const store = createRefundStore(deps.db);
  const refund = await store.byId(refundId);
  if (!refund) throw new RefundRefused("Refund not found.", 404);
  if (refund.status !== "pending" || refund.rail === "manual") throw new RefundRefused("Only a pending Xendit refund can be checked with Xendit.");
  if (!deps.xendit) throw new RefundRefused("Online payment is not set up.", 503);
  if (refund.xenditId) {
    const answer = refund.rail === "xendit-refund" ? await deps.xendit.getRefund(refund.xenditId) : await deps.xendit.getPayout(refund.xenditId);
    return (await settle(deps, refund, answer)).refund ?? refund;
  }
  return send(deps, refund);
}

/** After the Customer saved an account: sends every refund that waited for one. */
export async function sendWaitingRefunds(deps: RefundDeps, customerId: string): Promise<Refund[]> {
  const store = createRefundStore(deps.db);
  const sent: Refund[] = [];
  for (const waiting of await store.waitingForCustomer(customerId)) {
    const { changed, refund } = await store.apply(waiting.id, "destination-saved");
    if (changed) sent.push(await send(deps, refund));
  }
  return sent;
}

/**
 * A refused GCash or Maya refund becomes a payout (epic-crms#914): a Manager switches it, the refund waits for the Customer's
 * account, and they are emailed the account link. It is sent again only once they save it, under a new key, and only if it
 * still fits in what was paid. Never optimistic in CREOMS.
 */
export async function switchToPayout(deps: RefundDeps, refundId: string): Promise<Refund> {
  const moved = await deps.db.transaction(async (tx) => {
    const store = createRefundStore(tx);
    const current = await store.byId(refundId);
    if (!current) throw new RefundRefused("Refund not found.", 404);
    if (current.status !== "failed" || current.rail !== "xendit-refund") throw new RefundRefused("Only a failed GCash or Maya refund can be paid to an account instead.");
    await assertFits(tx, current.orderId, current.amountInCentavos, current.id);
    return store.apply(refundId, "switch-to-payout", {
      rail: "xendit-payout", retryCount: current.retryCount + 1, failureReason: null, xenditId: null,
      destinationMethod: null, destinationMasked: null, payoutChannel: null,
    });
  });
  if (!moved.changed) throw new RefundRefused("Only a failed GCash or Maya refund can be paid to an account instead.");
  await deps.mail("refund-need-account", moved.refund);
  return moved.refund;
}

export type ManualRefundInput = { amountInCentavos: number; reference: string; proofFileId: string; recordedByName: string };

/**
 * A Manager sent the money outside the system and marks the refund Refunded with the amount sent (owner's decision,
 * 2026-12-13), with the transfer's reference number and a screenshot of it. For a pending manual refund, or an older Xendit refund that failed or waited for an account. The amount may
 * differ from the approved one but must fit in what is left to refund on the Order. Settles a Return as Refunded and emails
 * the Customer once.
 */
export async function recordManualRefund(deps: RefundDeps, refundId: string, input: ManualRefundInput): Promise<Refund> {
  if (!Number.isInteger(input.amountInCentavos) || input.amountInCentavos <= 0) throw new RefundRefused("Enter the amount sent, more than ₱0.00.", 400);
  if (!input.reference?.trim()) throw new RefundRefused("Enter the transfer's reference number.", 400);
  if (!input.proofFileId?.trim()) throw new RefundRefused("Attach a screenshot of the transfer.", 400);
  const moved = await deps.db.transaction(async (tx) => {
    const store = createRefundStore(tx);
    const current = await store.byId(refundId);
    if (!current) throw new RefundRefused("Refund not found.", 404);
    const markable = (current.status === "pending" && current.rail === "manual") || current.status === "failed" || current.status === "waiting-destination";
    if (!markable) throw new RefundRefused(current.status === "succeeded" || current.status === "manual-done" ? "This refund is already marked Refunded." : "This refund is still with Xendit. Check it with Xendit first.");
    await assertFits(tx, current.orderId, input.amountInCentavos, current.id);
    return store.apply(refundId, "manual", {
      rail: "manual", amountInCentavos: input.amountInCentavos, proofFileId: input.proofFileId.trim(),
      manualReference: input.reference.trim(), recordedByName: input.recordedByName, failureReason: null,
    });
  });
  if (!moved.changed) throw new RefundRefused("This refund is already marked Refunded.");
  await completeReturnRefund(deps.db, moved.refund);
  await deps.mail("refund-sent", moved.refund);
  return moved.refund;
}

async function settle(deps: RefundDeps, refund: Refund, answer: XenditRefund) {
  const store = createRefundStore(deps.db);
  if (answer.status === "SUCCEEDED") {
    const { changed, refund: settled } = await store.apply(refund.id, "xendit-succeeded", { xenditId: answer.id, failureReason: null });
    if (changed) {
      await completeReturnRefund(deps.db, settled);
      await deps.mail("refund-sent", settled);
    }
    return { outcome: changed ? "succeeded" : "ignored", refund: settled } as const;
  }
  if (["FAILED", "CANCELLED", "REVERSED"].includes(answer.status)) {
    const { changed, refund: failed } = await store.apply(refund.id, "xendit-failed", { xenditId: answer.id, failureReason: answer.failureCode ?? answer.status });
    if (changed) await deps.mail("refund-failed", failed);
    if (!changed && refund.status === "succeeded") console.error(`Refund ${refund.id} was reported ${answer.status} after it succeeded; check it in Xendit.`);
    return { outcome: changed ? "failed" : "ignored", refund: failed } as const;
  }
  return { outcome: "pending", refund } as const;
}

/** A webhook's refund or payout, read back from Xendit (never trusted from the body), applied to our refund. */
export async function settleFromXendit(deps: RefundDeps, kind: "refund" | "payout", xenditId: string, referenceId?: string): Promise<{ outcome: "succeeded" | "failed" | "pending" | "ignored"; refund?: Refund }> {
  const store = createRefundStore(deps.db);
  // Xendit may answer before (or instead of) our saving its id: then our own refund id, sent as its reference, finds it.
  const refund = await store.byXenditId(xenditId) ?? (referenceId?.startsWith("ref_") ? await store.byId(referenceId) : null);
  if (!refund || !deps.xendit) return { outcome: "ignored" };
  if (refund.status === "succeeded" || refund.status === "manual-done") return { outcome: "ignored", refund };
  const answer = kind === "refund" ? await deps.xendit.getRefund(xenditId) : await deps.xendit.getPayout(xenditId);
  if (refund.xenditId !== xenditId && answer.referenceId !== refund.id) return { outcome: "ignored" };
  return settle(deps, refund, answer);
}
