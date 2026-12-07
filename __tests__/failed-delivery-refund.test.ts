import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, expect, test } from "vitest";
import { createTestDatabase } from "./helpers/test-database";
import { customers, orders, failedDeliveries, orderCancellations, stockOutbox } from "../lib/db/schema";
import { failedDeliveryCancellationReason, LALAMOVE_FAILED_REASON } from "../lib/orders/lalamove-failure";
import { requestFailedDeliveryRefund } from "../lib/orders/failed-delivery-refund";

const clients: Awaited<ReturnType<typeof createTestDatabase>>[] = [];
afterEach(async () => { for (const db of clients.splice(0)) await db.close(); });
const REFUSED = { ok: false, message: "This order can't be refunded here. Raise a ticket and we'll help." };

async function fixture(options: { status?: string; reason?: string; rebooked?: boolean } = {}) {
  const client = await createTestDatabase(); clients.push(client);
  const db = drizzle(client);
  await db.insert(customers).values([
    { id: "c1", firstName: "Maria", lastName: "Santos", fullName: "Maria Santos", email: "maria@example.com", contactNumber: "09171234567", marketingOptIn: false },
    { id: "c2", firstName: "Jo", lastName: "Cruz", fullName: "Jo Cruz", email: "jo@example.com", contactNumber: "09171234568", marketingOptIn: false },
  ]);
  const [order] = await db.insert(orders).values({ customerId: "c1", status: (options.status ?? "dispatched") as "dispatched", fulfillmentMethod: "delivery", paymentMethod: "cash-on-delivery", subtotalInCentavos: 10000 }).returning();
  await db.insert(failedDeliveries).values({ id: randomUUID(), orderId: order.id, reason: options.reason ?? LALAMOVE_FAILED_REASON, nextStep: "rebook", customerMessage: "x", staffId: "lalamove", staffName: "Lalamove", source: "lalamove", rebookedAt: options.rebooked ? new Date() : null });
  return { db, order, input: { orderId: order.id, customerId: "c1", customerName: "Maria Santos" } };
}

test("opens one customer cancellation with the unreachable reason and queues one audit event; a repeat is replayed", async () => {
  const { db, input } = await fixture();
  expect(await requestFailedDeliveryRefund(db, input)).toEqual({ ok: true, replayed: false });
  expect(await requestFailedDeliveryRefund(db, input)).toEqual({ ok: true, replayed: true });
  const rows = await db.select().from(orderCancellations);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ actorType: "customer", actorId: "c1", actorName: "Maria Santos", reason: failedDeliveryCancellationReason(LALAMOVE_FAILED_REASON) });
  const audits = (await db.select().from(stockOutbox)).filter(e => e.kind === "audit");
  expect(audits).toHaveLength(1);
  expect(audits[0].key).toBe(`order.refund_requested:${input.orderId}`);
  expect(audits[0].payload).toMatchObject({ action: "order.cancel_requested", actor: { type: "customer", id: "c1" } });
});
test("another customer's Order is not found", async () => {
  const { db, input } = await fixture();
  expect(await requestFailedDeliveryRefund(db, { ...input, customerId: "c2", customerName: "Jo Cruz" })).toEqual({ ok: false, message: "Order not found." });
  expect(await db.select().from(orderCancellations)).toHaveLength(0);
});
test.each([
  ["not dispatched", { status: "delivered" }],
  ["another reason", { reason: "Customer not home" }],
  ["already rebooked", { rebooked: true }],
])("refuses when %s", async (_name, options) => {
  const { db, input } = await fixture(options);
  expect(await requestFailedDeliveryRefund(db, input)).toEqual(REFUSED);
  expect(await db.select().from(orderCancellations)).toHaveLength(0);
});
test("refuses when a cancellation was opened by someone else", async () => {
  const { db, input } = await fixture();
  await db.insert(orderCancellations).values({ id: randomUUID(), orderId: input.orderId, reason: "x", actorType: "staff", actorId: "ana", actorName: "Ana" });
  expect(await requestFailedDeliveryRefund(db, input)).toEqual(REFUSED);
});
