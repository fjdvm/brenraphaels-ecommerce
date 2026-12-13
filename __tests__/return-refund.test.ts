import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { orderLines, orderReturnItems, orderReturns, orderXenditInvoices } from "../lib/db/schema";
import type { XenditClient } from "../lib/payments/xendit";
import { recordManualRefund } from "../lib/refunds/issue-refund";
import { issueReturnRefund } from "../lib/refunds/return-refund";
import { seedPaidOrder, type TestDb } from "./helpers/refund-fixtures";
import { createTestDatabase } from "./helpers/test-database";

let client: PGlite;
let db: TestDb;
let orderId: number;
const xendit = {
  createRefund: vi.fn(async (i: { refundId: string; amountInCentavos: number }) => ({ id: "rfd_r1", referenceId: i.refundId, status: "PENDING", amountInCentavos: i.amountInCentavos, failureCode: null })),
  getRefund: vi.fn(async (id: string) => ({ id, referenceId: "", status: "SUCCEEDED", amountInCentavos: 20000, failureCode: null })),
} as unknown as XenditClient;
const deps = () => ({ db, xendit, mail: async () => undefined });
const staff = { staffId: "mario", staffName: "Mario Cruz" };

beforeEach(async () => {
  client = await createTestDatabase();
  vi.clearAllMocks();
  ({ db, order: { id: orderId } } = await seedPaidOrder(client, { status: "delivered", paidAt: new Date(), totalInCentavos: 35500 }));
  await db.insert(orderXenditInvoices).values({ id: "inv_1", orderId, amountInCentavos: 35500, status: "PAID", invoiceUrl: "https://x", expiresAt: new Date(), paidAt: new Date(), paidAmountInCentavos: 35500, paymentChannel: "GCASH" });
});
afterEach(async () => { await client.close(); });

async function approvedReturn(patch: Partial<typeof orderReturns.$inferInsert> = {}) {
  const [line] = await db.insert(orderLines).values({ orderId, productName: "Ube jam", sizeLabel: "L", priceInCentavos: 10000, quantity: 2 } as never).returning();
  const [ret] = await db.insert(orderReturns).values({ orderId, reason: "damaged", amountInCentavos: 20000, status: "approved", goodsRequired: false, finalResolution: "refund", ...patch }).returning();
  await db.insert(orderReturnItems).values({ returnId: ret.id, orderLineId: line.id, productName: "Ube jam", sizeLabel: "L", quantity: 2, priceInCentavos: 10000 });
  return ret.id;
}

test("an approved refund Return opens a manual refund for its items, to the account the Customer gave, named after the Manager", async () => {
  const id = await approvedReturn({ refundMethod: "maya", refundAccountName: "Maria Santos", refundAccountNumber: "09998887777" });
  const refund = await issueReturnRefund(deps(), id, staff);
  expect(refund).toMatchObject({ source: "return", sourceId: String(id), amountInCentavos: 20000, rail: "manual", status: "pending", approvedByName: "Mario Cruz",
    destinationMethod: "maya", destinationAccountNumber: "09998887777", destinationSource: "request" });
  expect((await db.select().from(orderReturns).where(eq(orderReturns.id, id)))[0].status).toBe("approved");
  expect((await issueReturnRefund(deps(), id, staff)).id).toBe(refund.id);
  expect(xendit.createRefund).not.toHaveBeenCalled();
});

test("when a Manager marks it Refunded, the Return is Refunded with the amount sent and their reference", async () => {
  const id = await approvedReturn();
  const refund = await issueReturnRefund(deps(), id, staff);
  await recordManualRefund(deps(), refund.id, { amountInCentavos: 20000, reference: "GC-555", proofFileId: "f1", recordedByName: "Mario Cruz" });
  const [ret] = await db.select().from(orderReturns).where(eq(orderReturns.id, id));
  expect(ret).toMatchObject({ status: "refunded", refundAmountInCentavos: 20000, refundPaidMethod: "gcash", refundReference: "GC-555" });
  expect(ret.refundedAt).toBeInstanceOf(Date);
});

test("refuses a Return that is not waiting for its refund", async () => {
  const replacement = await approvedReturn({ finalResolution: "replacement" });
  await expect(issueReturnRefund(deps(), replacement, staff)).rejects.toThrow("This Return is not waiting for a refund.");
  const goods = await approvedReturn({ goodsRequired: true });
  await expect(issueReturnRefund(deps(), goods, staff)).rejects.toThrow("This Return is not waiting for a refund.");
});

test("the internal route refunds a Return for CREOMS's returns credential", async () => {
  vi.stubEnv("CREOMS_SERVICE_SECRET", "s".repeat(40));
  const { creomsReturnCredential, mintCreomsCredential } = await import("../lib/orders/creoms-credential");
  const id = await approvedReturn();
  vi.doMock("@/lib/refunds/internal-http", async (original) => ({ ...(await original<typeof import("../lib/refunds/internal-http")>()), liveRefundDeps: deps }));
  vi.doMock("@/lib/orders/staff-signal", () => ({ scheduleOrdersChanged: () => undefined }));
  const { POST } = await import("../app/api/internal/returns/[id]/refund/route");
  const call = (token: string, body: unknown = staff) => POST(new Request("https://shop.test/x", { method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: String(id) }) });
  expect((await call("nope")).status).toBe(401);
  const ok = await call(mintCreomsCredential({ secret: "s".repeat(40), ...creomsReturnCredential }));
  expect(ok.status).toBe(200);
  expect((await ok.json()).refund).toMatchObject({ source: "return", amountInCentavos: 20000 });
  expect((await call(mintCreomsCredential({ secret: "s".repeat(40), ...creomsReturnCredential }), { staffId: "x" })).status).toBe(400);
  vi.unstubAllEnvs();
});
