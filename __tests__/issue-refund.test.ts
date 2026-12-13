import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { customerRefundDestinations, orderRefunds, orderXenditInvoices } from "../lib/db/schema";
import type { XenditClient } from "../lib/payments/xendit";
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
/** An older refund made through Xendit before 2026-12-13, as it is stored. */
async function oldXenditRefund(patch: Partial<typeof orderRefunds.$inferInsert> = {}) {
  const [row] = await db.insert(orderRefunds).values({ id: `ref_${crypto.randomUUID()}`, orderId, customerId: "c1", source: "cancellation", sourceId: `old-${crypto.randomUUID()}`,
    amountInCentavos: 35500, rail: "xendit-refund", status: "pending", xenditInvoiceId: "inv_1", approvedByName: "Ana Reyes", ...patch }).returning();
  return row;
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

describe("issueRefund (refunds are sent by hand since 2026-12-13)", () => {
  test("never calls Xendit: a pending manual refund with the Customer's contact number as GCash, emailed once", async () => {
    await paidWith("GCASH");
    const xendit = fakeXendit();
    const refund = await issueRefund(deps(xendit), input());
    expect(refund).toMatchObject({ rail: "manual", status: "pending", xenditId: null, destinationMethod: "gcash",
      destinationAccountName: "Maria Santos", destinationAccountNumber: "09171234567", destinationSource: "contact-number" });
    expect(refund.destinationMasked).toMatch(/4567$/);
    expect(xendit.createRefund).not.toHaveBeenCalled();
    expect(xendit.createPayout).not.toHaveBeenCalled();
    expect(mails).toEqual([{ kind: "refund-started", refundId: refund.id }]);
    const again = await issueRefund(deps(xendit), input());
    expect(again.id).toBe(refund.id);
    expect(mails).toHaveLength(1);
  });

  test("a saved refund account wins over the contact number", async () => {
    await savedDestination();
    const refund = await issueRefund(deps(null), input());
    expect(refund).toMatchObject({ rail: "manual", status: "pending", destinationMethod: "bank-transfer", destinationAccountNumber: "001234567890", destinationBankName: "BDO", destinationSource: "saved" });
  });

  test("refuses an amount over what is left to refund", async () => {
    await issueRefund(deps(null), input({ amountInCentavos: 30000 }));
    await expect(issueRefund(deps(null), input({ sourceId: "cancel-2", amountInCentavos: 10000 })))
      .rejects.toThrow("The refund is more than what is left to refund on this Order.");
  });
});

describe("recordManualRefund (a Manager marks it Refunded)", () => {
  test("pending manual refund: manual-done with the amount sent, reference and name; emailed once", async () => {
    const refund = await issueRefund(deps(null), input());
    const done = await recordManualRefund(deps(null), refund.id, { amountInCentavos: 35000, reference: "GC-12345", proofFileId: "f1", recordedByName: "Ben Cruz" });
    expect(done).toMatchObject({ status: "manual-done", rail: "manual", amountInCentavos: 35000, manualReference: "GC-12345", proofFileId: "f1", recordedByName: "Ben Cruz" });
    expect(done.settledAt).toBeInstanceOf(Date);
    expect(mails.filter((m) => m.kind === "refund-sent")).toEqual([{ kind: "refund-sent", refundId: refund.id }]);
    await expect(recordManualRefund(deps(null), refund.id, { amountInCentavos: 35000, reference: "GC-12345", proofFileId: "f1", recordedByName: "Ben Cruz" })).rejects.toThrow("This refund is already marked Refunded.");
  });

  test("the reference number and the screenshot are required", async () => {
    const refund = await issueRefund(deps(null), input());
    await expect(recordManualRefund(deps(null), refund.id, { amountInCentavos: 35500, reference: " ", proofFileId: "f1", recordedByName: "Ben" })).rejects.toThrow("reference number");
    await expect(recordManualRefund(deps(null), refund.id, { amountInCentavos: 35500, reference: "GC-1", proofFileId: "", recordedByName: "Ben" })).rejects.toThrow("screenshot");
  });

  test("refuses zero, and an amount over what is left to refund", async () => {
    const refund = await issueRefund(deps(null), input({ amountInCentavos: 20000 }));
    await issueRefund(deps(null), input({ sourceId: "other", amountInCentavos: 15500 }));
    await expect(recordManualRefund(deps(null), refund.id, { amountInCentavos: 0, reference: "R-1", proofFileId: "f", recordedByName: "Ben" })).rejects.toThrow("Enter the amount sent");
    await expect(recordManualRefund(deps(null), refund.id, { amountInCentavos: 20001, reference: "R-1", proofFileId: "f", recordedByName: "Ben" })).rejects.toThrow("The refund is more than what is left to refund on this Order.");
  });

  test("an older Xendit refund still pending with Xendit cannot be marked by hand; a failed one can", async () => {
    const pending = await oldXenditRefund({ sourceId: "a", amountInCentavos: 100 });
    await expect(recordManualRefund(deps(null), pending.id, { amountInCentavos: 100, reference: "R-1", proofFileId: "f", recordedByName: "Ben" })).rejects.toThrow("still with Xendit");
    const failed = await oldXenditRefund({ sourceId: "b", amountInCentavos: 100, status: "failed" });
    expect(await recordManualRefund(deps(null), failed.id, { amountInCentavos: 100, reference: "R-1", proofFileId: "f", recordedByName: "Ben" })).toMatchObject({ status: "manual-done", rail: "manual" });
  });
});

describe("older Xendit refunds keep working", () => {
  test("retry from failed sends again with a new key; retry from pending is refused", async () => {
    await paidWith("GCASH");
    const failed = await oldXenditRefund({ status: "failed", failureReason: "TEMPORARY" });
    const xendit = fakeXendit({ createRefund: async (i: { refundId: string; amountInCentavos: number }) => ({ id: "rfd_2", referenceId: i.refundId, status: "PENDING", amountInCentavos: i.amountInCentavos, failureCode: null }) });
    const retried = await retryRefund(deps(xendit), failed.id);
    expect(retried).toMatchObject({ status: "pending", xenditId: "rfd_2", retryCount: 1, failureReason: null });
    expect(xendit.createRefund).toHaveBeenLastCalledWith(expect.objectContaining({ idempotencyKey: `${failed.id}-r1` }));
    await expect(retryRefund(deps(xendit), failed.id)).rejects.toThrow("Only a failed refund can be sent again.");
  });

  test("SUCCEEDED sends one 'sent' email even when delivered twice", async () => {
    const refund = await oldXenditRefund({ xenditId: "rfd_1" });
    const xendit = fakeXendit();
    expect(await settleFromXendit(deps(xendit), "refund", "rfd_1")).toMatchObject({ outcome: "succeeded" });
    expect(await settleFromXendit(deps(xendit), "refund", "rfd_1")).toMatchObject({ outcome: "ignored" });
    expect(mails.filter((m) => m.kind === "refund-sent")).toEqual([{ kind: "refund-sent", refundId: refund.id }]);
    expect((await db.select().from(orderRefunds).where(eq(orderRefunds.id, refund.id)))[0].status).toBe("succeeded");
  });

  test("Check on an unconfirmed refund sends again with the same key; a manual refund cannot be checked", async () => {
    const unconfirmed = await oldXenditRefund({ amountInCentavos: 30000 });
    const xendit = fakeXendit({ createRefund: async (i: { refundId: string; amountInCentavos: number }) => ({ id: "rfd_9", referenceId: i.refundId, status: "PENDING", amountInCentavos: i.amountInCentavos, failureCode: null }) });
    expect(await checkRefund(deps(xendit), unconfirmed.id)).toMatchObject({ status: "pending", xenditId: "rfd_9" });
    expect(xendit.createRefund).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: unconfirmed.id }));
    const manual = await issueRefund(deps(null), input({ amountInCentavos: 100 }));
    await expect(checkRefund(deps(xendit), manual.id)).rejects.toThrow("Only a pending Xendit refund can be checked with Xendit.");
  });

  test("a waiting refund is sent once the Customer saves an account", async () => {
    const waiting = await oldXenditRefund({ rail: "xendit-payout", status: "waiting-destination", xenditInvoiceId: null });
    await savedDestination({ method: "gcash", bankName: null, accountNumber: "09171234567" });
    const xendit = fakeXendit();
    const sent = await sendWaitingRefunds(deps(xendit), "c1");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ id: waiting.id, status: "pending", payoutChannel: "PH_GCASH" });
    expect(xendit.createPayout).toHaveBeenCalledTimes(1);
  });
});
