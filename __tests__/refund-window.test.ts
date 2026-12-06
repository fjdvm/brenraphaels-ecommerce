import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { afterEach, expect, test } from "vitest";
import { createTestDatabase } from "./helpers/test-database";
import { customers, orders } from "../lib/db/schema";
import { createRefundWindow } from "../lib/orders/refund-window";
import { returnWindow } from "../lib/returns/return-window";

const clients: Awaited<ReturnType<typeof createTestDatabase>>[] = [];
afterEach(async () => { for (const db of clients.splice(0)) await db.close(); });
const staff = { staffId: "mario", staffName: "Mario Cruz" };

async function fixture() {
  const client = await createTestDatabase(); clients.push(client);
  const db = drizzle(client);
  await db.insert(customers).values({ id: "c1", firstName: "Maria", lastName: "Santos", fullName: "Maria Santos", email: "maria@example.com", contactNumber: "09171234567", marketingOptIn: false });
  const [order] = await db.insert(orders).values({ customerId: "c1", status: "delivered", fulfillmentMethod: "delivery", paymentMethod: "gcash",
    subtotalInCentavos: 300000, deliveryFeeInCentavos: 0, deliveredAt: new Date() }).returning();
  return { db, order, service: createRefundWindow(db) };
}

test("extends the Refund window once by 24 hours with a reason, and the Customer window honours it", async () => {
  const { db, order, service } = await fixture();
  const { endsAt } = await service.extendWindow(order.id, { reason: "Customer was travelling", ...staff });
  const [row] = await db.select().from(orders).where(eq(orders.id, order.id));
  expect(endsAt.getTime()).toBe(row.deliveredAt!.getTime() + 48 * 3600_000);
  expect(row).toMatchObject({ refundWindowExtensionReason: "Customer was travelling", refundWindowExtendedById: "mario", refundWindowExtendedByName: "Mario Cruz" });
  await expect(service.extendWindow(order.id, { reason: "Again", ...staff })).rejects.toThrow("already extended once");
  const delivered = row.deliveredAt!.getTime();
  expect(returnWindow(delivered, delivered + 30 * 3600_000)).toEqual({ state: "closed" });
  expect(returnWindow(delivered, delivered + 30 * 3600_000, true)).toMatchObject({ state: "open" });
  expect(returnWindow(delivered, delivered + 49 * 3600_000, true)).toEqual({ state: "closed" });
});

test("will not extend an Order that is not delivered, and needs a reason", async () => {
  const { db, order, service } = await fixture();
  await expect(service.extendWindow(order.id, { reason: "  ", ...staff })).rejects.toThrow();
  await db.update(orders).set({ status: "dispatched" }).where(eq(orders.id, order.id));
  await expect(service.extendWindow(order.id, { reason: "Why", ...staff })).rejects.toThrow("Only a delivered or picked up Order");
});
