import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { customerRefundDestinations, orderRefunds, orderXenditInvoices } from "../lib/db/schema";
import { XenditError, type XenditClient } from "../lib/payments/xendit";
import { checkRefund, issueRefund, recordManualRefund, retryRefund, sendWaitingRefunds, settleFromXendit, type RefundMailKind } from "../lib/refunds/issue-refund";
import { seedPaidOrder, type TestDb } from "./helpers/refund-fixtures";
import { createTestDatabase } from "./helpers/test-database";

let client: PGlite;
let db: TestDb;
let orderId: number;
let mails: { kind: RefundMailKind; refundId: string }[];

function fakeXendit(overrides: Partial<Record<"createRefund" | "createPayout" | "getRefund" | "getPayout", (...args: never[]) => unknown>> = {}) {
  const ok = (id: string, status = "PENDING") => async (input: { refundId: string; amountInCentavos: number }) =>
    ({ id, referenceId: input.refundId, status, amountInCentavos: input.amountInCentavos, failureCode: null });
  return {
    createRefund: vi.fn(overrides.createRefund ?? ok("rfd_1")),
    createPayout: vi.fn(overrides.createPayout ?? ok("disb-1", "ACCEPTED")),
    getRefund: vi.fn(overrides.getRefund ?? (async (id: string) => ({ id, referenceId: "", status: "SUCCEEDED", amountInCentavos: 35500, failureCode: null }))),
    getPayout: vi.fn(overrides.getPayout ?? (async (id: string) => ({ id, referenceId: "", status: "SUCCEEDED", amountInCentavos: 35500, failureCode: null }))),
  } as unknown as XenditClient & Record<string, ReturnType<typeof vi.fn>>;
}
const deps = (xendit: XenditClient | null) => ({ db, xendit, mail: async (kind: RefundMailKind, refund: { id: string }) => { mails.push({ kind, refundId: refund.id }); } });
const input = (patch = {}) => ({ orderId, source: "cancellation" as const, sourceId: "cancel-1", amountInCentavos: 35500, approvedByName: "Ana Reyes", reason: "CANCELLATION" as const, ...patch });

async function paidWith(channel: string) {
  await db.insert(orderXenditInvoices).values({ id: "inv_1", orderId, amountInCentavos: 35500, status: "PAID", invoiceUrl: "https://x", expiresAt: new Date(), paidAt: new Date(), paidAmountInCentavos: 35500, paymentChannel: channel });
}
async function savedDestination(patch: Partial<typeof customerRefundDestinations.$inferInsert> = {}) {
  await db.insert(customerRefundDestinations).values({ customerId: "c1", method: "bank-transfer", accountName: "Maria Santos", accountNumber: "001234567890", bankName: "BDO", confirmedAt: new Date(), ...patch });
}

beforeEach(async () => {
  client = await createTestDatabase();
  ({ db, order: { id: orderId } } = await seedPaidOrder(client));
  mails = [];
});
afterEach(async () => { await client.close(); });

describe("issueRefund", () => {
  test("GCash-paid Order: refunds against the invoice and emails once", async () => {
    await paidWith("GCASH");
    const xendit = fakeXendit();
    const refund = await issueRefund(deps(xendit), input());
    expect(refund).toMatchObject({ rail: "xendit-refund", status: "pending", xenditId: "rfd_1", destinationMethod: "gcash" });
    expect(xendit.createRefund).toHaveBeenCalledWith(expect.objectContaining({ invoiceId: "inv_1", amountInCentavos: 35500, refundId: refund.id }));
    expect(mails).toEqual([{ kind: "refund-started", refundId: refund.id }]);
    const again = await issueRefund(deps(xendit), input());
    expect(again.id).toBe(refund.id);
    expect(xendit.createRefund).toHaveBeenCalledTimes(1);
    expect(mails).toHaveLength(1);
  });

  test("bank-paid Order with a saved BDO destination: pays out to PH_BDO; the row keeps only the masked number", async () => {
    await paidWith("BPI");
    await savedDestination();
    const xendit = fakeXendit();
    const refund = await issueRefund(deps(xendit), input());
    expect(refund).toMatchObject({ rail: "xendit-payout", status: "pending", xenditId: "disb-1", payoutChannel: "PH_BDO", destinationMethod: "bank-transfer" });
    expect(refund.destinationMasked).toMatch(/7890$/);
    expect(JSON.stringify(refund)).not.toContain("001234567890");
    expect(xendit.createPayout).toHaveBeenCalledWith(expect.objectContaining({ channelCode: "PH_BDO", accountNumber: "001234567890", accountName: "Maria Santos" }));
  });

  test("no destination: waiting-destination and one needDestination email; sendWaitingRefunds then sends exactly one payout", async () => {
    const xendit = fakeXendit();
    const refund = await issueRefund(deps(xendit), input());
    expect(refund).toMatchObject({ rail: "xendit-payout", status: "waiting-destination" });
    expect(mails).toEqual([{ kind: "refund-need-account", refundId: refund.id }]);
    await savedDestination({ method: "gcash", bankName: null, accountNumber: "09171234567" });
    const sent = await sendWaitingRefunds(deps(xendit), "c1");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ status: "pending", payoutChannel: "PH_GCASH" });
    expect(await sendWaitingRefunds(deps(xendit), "c1")).toHaveLength(0);
    expect(xendit.createPayout).toHaveBeenCalledTimes(1);
  });

  test("unknown bank: failed with the manual message", async () => {
    await savedDestination({ bankName: "Bank of Nowhere" });
    const refund = await issueRefund(deps(fakeXendit()), input());
    expect(refund).toMatchObject({ status: "failed", failureReason: "Xendit can't send to Bank of Nowhere. Refund this one manually." });
  });

  test("Xendit refuses: failed with Xendit's message, nothing thrown", async () => {
    await paidWith("PAYMAYA");
    const xendit = fakeXendit({ createRefund: async () => { throw new XenditError("INSUFFICIENT_BALANCE", 400); } });
    const refund = await issueRefund(deps(xendit), input());
    expect(refund).toMatchObject({ status: "failed", failureReason: "INSUFFICIENT_BALANCE" });
    // The Customer is told it is delayed (epic-crms#914), once.
    expect(mails).toEqual([{ kind: "refund-failed", refundId: refund.id }]);
  });

  test("Xendit not set up: failed and says so", async () => {
    await paidWith("GCASH");
    expect(await issueRefund(deps(null), input())).toMatchObject({ status: "failed", failureReason: "Online payment is not set up." });
  });

  test("refuses an amount over what is left to refund", async () => {
    await paidWith("GCASH");
    await issueRefund(deps(fakeXendit()), input({ amountInCentavos: 30000 }));
    await expect(issueRefund(deps(fakeXendit()), input({ sourceId: "cancel-2", amountInCentavos: 10000 })))
      .rejects.toThrow("The refund is more than what is left to refund on this Order.");
  });

  test("retry from failed sends again with a new key; retry from pending is refused", async () => {
    await paidWith("GCASH");
    let calls = 0;
    const xendit = fakeXendit({ createRefund: async (i: { refundId: string; amountInCentavos: number }) => {
      if (calls++ === 0) throw new XenditError("TEMPORARY", 400);
      return { id: "rfd_2", referenceId: i.refundId, status: "PENDING", amountInCentavos: i.amountInCentavos, failureCode: null };
    } });
    const failed = await issueRefund(deps(xendit), input());
    expect(failed.status).toBe("failed");
    const retried = await retryRefund(deps(xendit), failed.id);
    expect(retried).toMatchObject({ status: "pending", xenditId: "rfd_2", retryCount: 1, failureReason: null });
    expect(xendit.createRefund).toHaveBeenLastCalledWith(expect.objectContaining({ idempotencyKey: `${failed.id}-r1` }));
    await expect(retryRefund(deps(xendit), failed.id)).rejects.toThrow("Only a failed refund can be sent again.");
  });

  test("manual record from failed sets manual-done with proof and reference", async () => {
    await savedDestination({ bankName: "Bank of Nowhere" });
    const failed = await issueRefund(deps(fakeXendit()), input());
    const done = await recordManualRefund(deps(fakeXendit()), failed.id, { proofFileId: "f1", reference: "BN-123", recordedByName: "Ben Cruz" });
    expect(done).toMatchObject({ status: "manual-done", rail: "manual", proofFileId: "f1", manualReference: "BN-123" });
    expect(done.settledAt).toBeInstanceOf(Date);
  });
});

describe("settleFromXendit", () => {
  test("SUCCEEDED sends one 'sent' email even when delivered twice", async () => {
    await paidWith("GCASH");
    const xendit = fakeXendit();
    const refund = await issueRefund(deps(xendit), input());
    expect(await settleFromXendit(deps(xendit), "refund", "rfd_1")).toMatchObject({ outcome: "succeeded" });
    expect(await settleFromXendit(deps(xendit), "refund", "rfd_1")).toMatchObject({ outcome: "ignored" });
    expect(mails.filter((m) => m.kind === "refund-sent")).toEqual([{ kind: "refund-sent", refundId: refund.id }]);
    expect((await db.select().from(orderRefunds).where(eq(orderRefunds.id, refund.id)))[0].status).toBe("succeeded");
  });

  test("a REVERSED payout is failed with its code; an unknown id is ignored", async () => {
    await savedDestination();
    const xendit = fakeXendit({ getPayout: async (id: string) => ({ id, referenceId: "", status: "REVERSED", amountInCentavos: 35500, failureCode: "INVALID_DESTINATION" }) });
    await issueRefund(deps(xendit), input());
    expect(await settleFromXendit(deps(xendit), "payout", "disb-1")).toMatchObject({ outcome: "failed", refund: { status: "failed", failureReason: "INVALID_DESTINATION" } });
    expect(await settleFromXendit(deps(xendit), "payout", "disb-unknown")).toEqual({ outcome: "ignored" });
  });
});

describe("money is never sent twice when Xendit does not answer clearly", () => {
  test("a timeout leaves the refund pending; Check sends again with the same key, and Retry is refused", async () => {
    await paidWith("GCASH");
    let calls = 0;
    const xendit = fakeXendit({ createRefund: async (i: { refundId: string; amountInCentavos: number }) => {
      if (calls++ === 0) throw new XenditError("The operation was aborted due to timeout");
      return { id: "rfd_9", referenceId: i.refundId, status: "PENDING", amountInCentavos: i.amountInCentavos, failureCode: null };
    } });
    const unconfirmed = await issueRefund(deps(xendit), input());
    expect(unconfirmed).toMatchObject({ status: "pending", xenditId: null, failureReason: "Xendit did not confirm this refund yet. Check with Xendit before doing anything else." });
    await expect(retryRefund(deps(xendit), unconfirmed.id)).rejects.toThrow("Only a failed refund can be sent again.");
    const checked = await checkRefund(deps(xendit), unconfirmed.id);
    expect(checked).toMatchObject({ status: "pending", xenditId: "rfd_9", failureReason: null });
    expect((xendit.createRefund as unknown as ReturnType<typeof vi.fn>).mock.calls.map(([i]) => (i as { idempotencyKey: string }).idempotencyKey)).toEqual([unconfirmed.id, unconfirmed.id]);
  });

  test("a 5xx or a 409 is unconfirmed, not refused; a 400 is refused", async () => {
    await paidWith("GCASH");
    const five = await issueRefund(deps(fakeXendit({ createRefund: async () => { throw new XenditError("SERVER_ERROR", 503); } })), input({ amountInCentavos: 100 }));
    expect(five.status).toBe("pending");
    const conflict = await issueRefund(deps(fakeXendit({ createRefund: async () => { throw new XenditError("DUPLICATE", 409); } })), input({ sourceId: "c-2", amountInCentavos: 100 }));
    expect(conflict.status).toBe("pending");
    const refused = await issueRefund(deps(fakeXendit({ createRefund: async () => { throw new XenditError("INVALID", 400); } })), input({ sourceId: "c-3", amountInCentavos: 100 }));
    expect(refused.status).toBe("failed");
  });

  test("Xendit answering FAILED keeps its id on the failed refund", async () => {
    await paidWith("GCASH");
    const refund = await issueRefund(deps(fakeXendit({ createRefund: async (i: { refundId: string }) => ({ id: "rfd_bad", referenceId: i.refundId, status: "FAILED", amountInCentavos: 35500, failureCode: "REFUND_NOT_SUPPORTED" }) })), input());
    expect(refund).toMatchObject({ status: "failed", xenditId: "rfd_bad", failureReason: "REFUND_NOT_SUPPORTED" });
  });

  test("Retry and record-by-hand refuse an amount another refund already covers", async () => {
    await paidWith("GCASH");
    const items = await issueRefund(deps(fakeXendit({ createRefund: async () => { throw new XenditError("INVALID", 400); } })), input({ sourceId: "items", amountInCentavos: 20000 }));
    expect(items.status).toBe("failed");
    await issueRefund(deps(fakeXendit()), input({ sourceId: "order", amountInCentavos: 35500 }));
    await expect(retryRefund(deps(fakeXendit()), items.id)).rejects.toThrow("The refund is more than what is left to refund on this Order.");
    await expect(recordManualRefund(deps(fakeXendit()), items.id, { proofFileId: "f", reference: "R", recordedByName: "Ben" })).rejects.toThrow("The refund is more than what is left to refund on this Order.");
  });

  test("a webhook for a refund whose id was never saved is matched by our reference", async () => {
    await paidWith("GCASH");
    const xendit = fakeXendit({
      createRefund: async () => { throw new XenditError("timeout"); },
      getRefund: async (id: string) => ({ id, referenceId: refundIdHolder.id, status: "SUCCEEDED", amountInCentavos: 35500, failureCode: null }),
    });
    const refundIdHolder = await issueRefund(deps(xendit), input());
    expect(await settleFromXendit(deps(xendit), "refund", "rfd_late", refundIdHolder.id)).toMatchObject({ outcome: "succeeded", refund: { xenditId: "rfd_late" } });
    const other = fakeXendit({ getRefund: async (id: string) => ({ id, referenceId: "ref_someone_else", status: "SUCCEEDED", amountInCentavos: 1, failureCode: null }) });
    expect(await settleFromXendit(deps(other), "refund", "rfd_x", "ref_unknown")).toEqual({ outcome: "ignored" });
  });
});
