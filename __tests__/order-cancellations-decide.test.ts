import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, expect, test } from "vitest";

import { orderCancellations, stockOutbox } from "../lib/db/schema";
import { createOrderCancellations } from "../lib/orders/cancellations";
import { seedPaidOrder, type TestDb } from "./helpers/refund-fixtures";
import { createTestDatabase } from "./helpers/test-database";

let client: PGlite;
let db: TestDb;
const manager = { id: "m1", name: "Ana Reyes" };

beforeEach(async () => { client = await createTestDatabase(); });
afterEach(async () => { await client.close(); });

async function seedRequest(actorType: "customer" | "staff") {
  let order;
  ({ db, order } = await seedPaidOrder(client, { status: "dispatched", paidAt: new Date() }));
  await db.insert(orderCancellations).values({ id: "req-1", orderId: order.id, reason: "Wrong address", actorType, actorId: "s1", actorName: "Mark Staff" });
  return order;
}

const emails = () => db.select().from(stockOutbox);

test.each(["approved", "declined"] as const)("a request Staff started is the shop's own: %s sends the Customer nothing", async (decision) => {
  const order = await seedRequest("staff");
  await createOrderCancellations(db as never).decide(order.id, "req-1", decision, "Rider already near", manager);
  expect(await emails()).toEqual([]);
});

test("a Customer's own request is answered without naming anyone or promising Staff steps", async () => {
  const order = await seedRequest("customer");
  await createOrderCancellations(db as never).decide(order.id, "req-1", "approved", "", manager);
  const [email] = await emails();
  const payload = email.payload as { title: string; body: string };
  expect(payload.title).toBe(`Order #${order.id}: cancellation request approved`);
  expect(payload.body).toBe("Your cancellation request was approved. We'll email you once your Order is cancelled and any refund is on its way.");
  expect(payload.body).not.toContain("Ana Reyes");
});

test("a declined Customer request says why, without naming anyone", async () => {
  const order = await seedRequest("customer");
  await createOrderCancellations(db as never).decide(order.id, "req-1", "declined", "It was already delivered", manager);
  const [email] = await emails();
  expect((email.payload as { body: string }).body).toBe("Your cancellation request was declined: It was already delivered. Your Order has not been cancelled.");
});
