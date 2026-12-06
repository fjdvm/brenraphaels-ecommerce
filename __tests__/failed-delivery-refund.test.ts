import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, expect, test } from "vitest";

import { failedDeliveries, orderCancellations, tickets } from "../lib/db/schema";
import { createOrderCancellations } from "../lib/orders/cancellations";
import { failedDeliveryOptions } from "../lib/orders/failed-delivery-options";
import { FAILED_DELIVERY_REFUND_REASON } from "../lib/orders/lalamove-failure";
import { seedPaidOrder, type TestDb } from "./helpers/refund-fixtures";
import { createTestDatabase } from "./helpers/test-database";

let client: PGlite;
let db: TestDb;
const customer = { type: "customer" as const, id: "c1", name: "Maria Santos" };

beforeEach(async () => { client = await createTestDatabase(); });
afterEach(async () => { await client.close(); });

async function failedOrder(reason: string) {
  let order;
  ({ db, order } = await seedPaidOrder(client, { status: "dispatched", fulfillmentMethod: "delivery", paidAt: new Date() }));
  await db.insert(failedDeliveries).values({ id: "00000000-0000-4000-8000-000000000001", orderId: order.id, reason, nextStep: "await-customer", customerMessage: "We couldn't reach you.", staffId: "lalamove", staffName: "Lalamove", source: "lalamove", lalamoveBookingId: "LL1" });
  return order;
}

test("after Lalamove could not reach them, the Customer may ask for a refund, once, for a Manager to decide", async () => {
  const order = await failedOrder("Recipient unreachable");
  const service = createOrderCancellations(db as never);
  const first = await service.request(order.id, { reason: FAILED_DELIVERY_REFUND_REASON }, customer);
  expect(first).toMatchObject({ status: "waiting-manager" });
  expect(await service.request(order.id, { reason: FAILED_DELIVERY_REFUND_REASON }, customer)).toMatchObject({ requestId: first.requestId });
  expect(await db.select().from(orderCancellations)).toEqual([expect.objectContaining({ actorType: "customer", approvalStatus: "waiting-manager", reason: FAILED_DELIVERY_REFUND_REASON })]);
});

test("a failure the Customer did not cause, or none at all, still refuses the Customer", async () => {
  const order = await failedOrder("Damaged in transit");
  await expect(createOrderCancellations(db as never).request(order.id, { reason: "Refund please" }, customer)).rejects.toThrow("can't be cancelled here");
  await client.close();
  client = await createTestDatabase();
  ({ db } = await seedPaidOrder(client, { status: "dispatched", fulfillmentMethod: "delivery" }));
  await expect(createOrderCancellations(db as never).request(order.id, { reason: "Refund please" }, customer)).rejects.toThrow("can't be cancelled here");
});

test("options: a refund only while no cancellation exists, and the Order's open Ticket for a redelivery", async () => {
  const order = await failedOrder("Recipient unreachable");
  expect(await failedDeliveryOptions(db as never, "c1", [order.id])).toEqual(new Map([[order.id, { canRequestRefund: true, ticketId: null, redeliveryFee: null }]]));
  const [ticket] = await db.insert(tickets).values({ customerId: "c1", subject: "Delivery failed", category: "order", orderId: order.id }).returning();
  await db.insert(orderCancellations).values({ id: "req-1", orderId: order.id, reason: "x", actorType: "customer", actorId: "c1", actorName: "Maria Santos" });
  expect(await failedDeliveryOptions(db as never, "c1", [order.id])).toEqual(new Map([[order.id, { canRequestRefund: false, ticketId: ticket.id, redeliveryFee: null }]]));
  expect(await failedDeliveryOptions(db as never, "someone-else", [order.id])).toEqual(new Map([[order.id, { canRequestRefund: false, ticketId: null, redeliveryFee: null }]]));
});
