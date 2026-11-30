import { and, desc, eq, inArray } from "drizzle-orm";

import { customerRefundDestinations, orderRefunds, orders, orderXenditInvoices, type RefundSource } from "@/lib/db/schema";
import { getDatabase } from "@/lib/db";
import { refundDestinationLink, sendRefundEmail, type RefundEmailKind } from "@/lib/email/refund-emails";
import { sendOnceAndRecord } from "@/lib/email/outcomes";
import { amountDue } from "@/lib/orders/online-payment";
import { createOrderStore } from "@/lib/orders/orders";
import { XenditError, type XenditClient, type XenditRefund } from "@/lib/payments/xendit";
import { maskAccountNumber } from "@/lib/returns/refund-destination";

import { chooseRail, payoutChannelFor } from "./rail";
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
};

export class RefundRefused extends Error {
  constructor(message: string, readonly status = 409) {
    super(message);
    this.name = "RefundRefused";
  }
}

const PAID = ["PAID", "SETTLED"];
const WALLET: Record<string, "gcash" | "maya"> = { GCASH: "gcash", PAYMAYA: "maya" };
const message = (error: unknown) => (error instanceof XenditError ? error.message : "Xendit could not be reached.");

/** The real mailer: one email per refund per kind, recorded with the Order's email outcomes and retried by the job. */
export function refundMailer(db = getDatabase()): RefundMailer {
  return async (kind, refund) => {
    const recipient = await createOrderStore(db).customerEmailForOrder(refund.orderId);
    if (!recipient) return;
    const email = { orderId: refund.orderId, amountInCentavos: refund.amountInCentavos, destinationMethod: refund.destinationMethod, link: refundDestinationLink(refund.id) };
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
    .orderBy(desc(orderXenditInvoices.paidAt));
  return invoice ?? null;
}

/** Sends the money for a refund that is now pending. Never throws: a refusal leaves the refund failed with the reason. */
async function send(deps: RefundDeps, refund: Refund, idempotencyKey: string): Promise<Refund> {
  const store = createRefundStore(deps.db);
  const fail = async (reason: string) => (await store.apply(refund.id, "xendit-failed", { failureReason: reason })).refund;
  if (!deps.xendit) return fail("Online payment is not set up.");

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
    return fail(message(error));
  }
  if (["FAILED", "CANCELLED", "REVERSED"].includes(answer.status)) return fail(answer.failureCode ?? answer.status);
  const pending = await store.record(refund.id, { xenditId: answer.id });
  await deps.mail("refund-started", pending);
  if (answer.status === "SUCCEEDED") return (await settle(deps, pending, answer)).refund ?? pending;
  return pending;
}

/** Issues a refund once a person approved it. A second call for the same source returns the first refund untouched. */
export async function issueRefund(deps: RefundDeps, input: IssueInput): Promise<Refund> {
  const store = createRefundStore(deps.db);
  const [order] = await deps.db.select().from(orders).where(eq(orders.id, input.orderId));
  if (!order) throw new RefundRefused("Order not found.", 404);
  if (!Number.isInteger(input.amountInCentavos) || input.amountInCentavos <= 0) throw new RefundRefused("The refund amount must be more than zero.", 400);

  const existing = (await deps.db.select().from(orderRefunds).where(and(eq(orderRefunds.source, input.source), eq(orderRefunds.sourceId, input.sourceId))))[0];
  if (existing) return existing;

  const invoice = await paidInvoiceOf(deps.db, order.id);
  const paid = invoice ? invoice.paidAmountInCentavos ?? invoice.amountInCentavos : amountDue(order);
  if (input.amountInCentavos > paid - (await store.committedForOrder(order.id))) {
    throw new RefundRefused("The refund is more than what is left to refund on this Order.");
  }

  const choice = chooseRail({ paidInvoice: invoice ? { id: invoice.id, paymentChannel: invoice.paymentChannel } : null });
  const [destination] = choice.rail === "xendit-payout"
    ? await deps.db.select().from(customerRefundDestinations).where(eq(customerRefundDestinations.customerId, order.customerId))
    : [];
  const waiting = choice.rail === "xendit-payout" && !destination;

  const { created, refund } = await store.insert({
    id: `ref_${crypto.randomUUID()}`,
    orderId: order.id, customerId: order.customerId, source: input.source, sourceId: input.sourceId, amountInCentavos: input.amountInCentavos,
    rail: choice.rail, status: waiting ? "waiting-destination" : "pending",
    xenditInvoiceId: choice.rail === "xendit-refund" ? choice.invoiceId : null,
    destinationMethod: choice.rail === "xendit-refund" ? WALLET[invoice?.paymentChannel?.toUpperCase() ?? ""] ?? null : null,
    approvedByName: input.approvedByName,
  });
  if (!created) return refund;
  if (waiting) {
    await deps.mail("refund-need-account", refund);
    return refund;
  }
  return send(deps, refund, refund.id);
}

/** Sends a failed refund again, with a fresh idempotency key so Xendit treats it as a new attempt. */
export async function retryRefund(deps: RefundDeps, refundId: string): Promise<Refund> {
  const store = createRefundStore(deps.db);
  const current = await store.byId(refundId);
  if (!current) throw new RefundRefused("Refund not found.", 404);
  const retryCount = current.retryCount + 1;
  const { changed, refund } = await store.apply(refundId, "retry", { retryCount, failureReason: null, xenditId: null });
  if (!changed) throw new RefundRefused("Only a failed refund can be sent again.");
  return send(deps, refund, `${refund.id}-r${retryCount}`);
}

/** After the Customer saved an account: sends every refund that waited for one. */
export async function sendWaitingRefunds(deps: RefundDeps, customerId: string): Promise<Refund[]> {
  const store = createRefundStore(deps.db);
  const sent: Refund[] = [];
  for (const waiting of await store.waitingForCustomer(customerId)) {
    const { changed, refund } = await store.apply(waiting.id, "destination-saved");
    if (changed) sent.push(await send(deps, refund, refund.id));
  }
  return sent;
}

/** A person sent the money outside Xendit, with proof. Only for a refund Xendit could not send. */
export async function recordManualRefund(deps: RefundDeps, refundId: string, input: { proofFileId: string; reference: string; recordedByName: string }): Promise<Refund> {
  const store = createRefundStore(deps.db);
  const { changed, refund } = await store.apply(refundId, "manual", { rail: "manual", proofFileId: input.proofFileId, manualReference: input.reference });
  if (!changed) throw new RefundRefused("Only a refund Xendit could not send can be recorded as sent by hand.");
  await deps.mail("refund-sent", refund);
  return refund;
}

async function settle(deps: RefundDeps, refund: Refund, answer: XenditRefund) {
  const store = createRefundStore(deps.db);
  if (answer.status === "SUCCEEDED") {
    const { changed, refund: settled } = await store.apply(refund.id, "xendit-succeeded");
    if (changed) await deps.mail("refund-sent", settled);
    return { outcome: changed ? "succeeded" : "ignored", refund: settled } as const;
  }
  if (["FAILED", "CANCELLED", "REVERSED"].includes(answer.status)) {
    const { changed, refund: failed } = await store.apply(refund.id, "xendit-failed", { failureReason: answer.failureCode ?? answer.status });
    return { outcome: changed ? "failed" : "ignored", refund: failed } as const;
  }
  return { outcome: "pending", refund } as const;
}

/** A webhook's refund or payout, read back from Xendit (never trusted from the body), applied to our refund. */
export async function settleFromXendit(deps: RefundDeps, kind: "refund" | "payout", xenditId: string): Promise<{ outcome: "succeeded" | "failed" | "pending" | "ignored"; refund?: Refund }> {
  const refund = await createRefundStore(deps.db).byXenditId(xenditId);
  if (!refund || !deps.xendit) return { outcome: "ignored" };
  const answer = kind === "refund" ? await deps.xendit.getRefund(xenditId) : await deps.xendit.getPayout(xenditId);
  return settle(deps, refund, answer);
}
