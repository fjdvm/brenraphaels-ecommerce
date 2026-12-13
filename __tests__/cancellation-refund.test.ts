import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { failedDeliveries, orderRefunds, orderXenditInvoices } from "../lib/db/schema";
import type { XenditClient } from "../lib/payments/xendit";
import { CUSTOMER_FAULT_REASONS, keptDeliveryFee, refundCancelledOrder } from "../lib/refunds/cancellation-refund";
import { seedPaidOrder, type TestDb } from "./helpers/refund-fixtures";
import { createTestDatabase } from "./helpers/test-database";

let client: PGlite;
let db: TestDb;
const xendit = { createRefund: vi.fn(async (i: { refundId: string; amountInCentavos: number }) => ({ id: "rfd_1", referenceId: i.refundId, status: "PENDING", amountInCentavos: i.amountInCentavos, failureCode: null })) } as unknown as XenditClient;
const deps = () => ({ db, xendit, mail: async () => undefined });

beforeEach(async () => { client = await createTestDatabase(); vi.clearAllMocks(); });
afterEach(async () => { await client.close(); });

test("a paid Order that is cancelled opens a refund in full, once, under the approver's name", async () => {
  let order;
  ({ db, order } = await seedPaidOrder(client, { status: "cancelled", paidAt: new Date(), totalInCentavos: 35500 }));
  await db.insert(orderXenditInvoices).values({ id: "inv_1", orderId: order.id, amountInCentavos: 35500, status: "PAID", invoiceUrl: "https://x", expiresAt: new Date(), paidAt: new Date(), paidAmountInCentavos: 35500, paymentChannel: "GCASH" });
  const refund = await refundCancelledOrder(deps(), { orderId: order.id, approvedByName: "Ana Reyes" });
  expect(refund).toMatchObject({ source: "cancellation", sourceId: `order-${order.id}`, amountInCentavos: 35500, rail: "manual", status: "pending", approvedByName: "Ana Reyes" });
  expect((await refundCancelledOrder(deps(), { orderId: order.id, approvedByName: "Ana Reyes" }))?.id).toBe(refund?.id);
  // Sent by hand since 2026-12-13: nothing goes to Xendit.
  expect(xendit.createRefund).not.toHaveBeenCalled();
});

test("an unpaid Order needs no refund", async () => {
  let order;
  ({ db, order } = await seedPaidOrder(client, { status: "cancelled", paidAt: null }));
  expect(await refundCancelledOrder(deps(), { orderId: order.id, approvedByName: "Ana Reyes" })).toBeNull();
});

test("cancelled items on a paid Order refund only those items", async () => {
  let order;
  ({ db, order } = await seedPaidOrder(client, { status: "paid", paidAt: new Date(), totalInCentavos: 35500 }));
  await db.insert(orderXenditInvoices).values({ id: "inv_1", orderId: order.id, amountInCentavos: 35500, status: "PAID", invoiceUrl: "https://x", expiresAt: new Date(), paidAt: new Date(), paidAmountInCentavos: 35500, paymentChannel: "GCASH" });
  const refund = await refundCancelledOrder(deps(), { orderId: order.id, approvedByName: "Ana Reyes", items: { lineIds: [3, 1], amountInCentavos: 12000 } });
  expect(refund).toMatchObject({ sourceId: `order-${order.id}-items-1-3`, amountInCentavos: 12000 });
});

test("the delivery fee is kept only for a failed delivery the Customer caused", () => {
  expect(CUSTOMER_FAULT_REASONS).toEqual(["Customer not home", "Wrong or incomplete address", "Refused the item", "Recipient unreachable"]);
  for (const reason of CUSTOMER_FAULT_REASONS) expect(keptDeliveryFee({ reason, deliveryFeeInCentavos: 12000 })).toBe(12000);
  expect(keptDeliveryFee({ reason: "Damaged in transit", deliveryFeeInCentavos: 12000 })).toBe(0);
  expect(keptDeliveryFee({ reason: "No rider found", deliveryFeeInCentavos: 12000 })).toBe(0);
  expect(keptDeliveryFee({ reason: "Refused to pay COD", deliveryFeeInCentavos: 12000 })).toBe(0);
  expect(keptDeliveryFee({ reason: null, deliveryFeeInCentavos: 12000 })).toBe(0);
  expect(keptDeliveryFee({ reason: "Customer not home", deliveryFeeInCentavos: 0 })).toBe(0);
  expect(keptDeliveryFee({ reason: "Customer not home", deliveryFeeInCentavos: null })).toBe(0);
});

async function dispatchedPaid(failedReason: string | null, fee = 12000) {
  let order;
  ({ db, order } = await seedPaidOrder(client, { status: "cancelled", fulfillmentMethod: "delivery", paidAt: new Date(), subtotalInCentavos: 38000, deliveryFeeInCentavos: fee, totalInCentavos: 38000 + fee }));
  await db.insert(orderXenditInvoices).values({ id: "inv_1", orderId: order.id, amountInCentavos: 38000 + fee, status: "PAID", invoiceUrl: "https://x", expiresAt: new Date(), paidAt: new Date(), paidAmountInCentavos: 38000 + fee, paymentChannel: "GCASH" });
  if (failedReason) await db.insert(failedDeliveries).values({ id: "f1", orderId: order.id, reason: failedReason, nextStep: "request-cancellation", customerMessage: "We could not deliver.", staffId: "s1", staffName: "Ana" });
  return order;
}

test("cancelled after a Customer-caused failed delivery: the items are refunded and the delivery fee is kept", async () => {
  const order = await dispatchedPaid("Customer not home");
  const refund = await refundCancelledOrder(deps(), { orderId: order.id, approvedByName: "Ana Reyes", source: "dispatched-cancellation", sourceId: "req-1" });
  expect(refund).toMatchObject({ source: "dispatched-cancellation", amountInCentavos: 38000, deliveryFeeKeptInCentavos: 12000, deliveryFeeKeptReason: "Customer not home" });
});

test("cancelled after damage in transit, or with no failed delivery, refunds in full", async () => {
  const damaged = await dispatchedPaid("Damaged in transit");
  expect(await refundCancelledOrder(deps(), { orderId: damaged.id, approvedByName: "Ana Reyes", source: "dispatched-cancellation", sourceId: "req-1" }))
    .toMatchObject({ amountInCentavos: 50000, deliveryFeeKeptInCentavos: null, deliveryFeeKeptReason: null });
  await client.close(); client = await createTestDatabase();
  const plain = await dispatchedPaid(null);
  expect(await refundCancelledOrder(deps(), { orderId: plain.id, approvedByName: "Ana Reyes", source: "dispatched-cancellation", sourceId: "req-1" }))
    .toMatchObject({ amountInCentavos: 50000 });
});

test("free delivery: nothing to keep, so a Customer-caused failure refunds in full", async () => {
  const order = await dispatchedPaid("Customer not home", 0);
  expect(await refundCancelledOrder(deps(), { orderId: order.id, approvedByName: "Ana Reyes", source: "dispatched-cancellation", sourceId: "req-1" }))
    .toMatchObject({ amountInCentavos: 38000 });
});

test("a kept fee larger than what is left to refund issues nothing", async () => {
  const order = await dispatchedPaid("Customer not home");
  await db.insert(orderRefunds).values({ id: "r-earlier", orderId: order.id, customerId: "c1", source: "cancellation", sourceId: `order-${order.id}-items-1`, amountInCentavos: 45000, rail: "xendit-refund", status: "succeeded", approvedByName: "Ana Reyes" } as never);
  expect(await refundCancelledOrder(deps(), { orderId: order.id, approvedByName: "Ana Reyes", source: "dispatched-cancellation", sourceId: "req-1" })).toBeNull();
  expect(xendit.createRefund).not.toHaveBeenCalled();
});
