import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { afterEach, expect, test, vi } from "vitest";
import { createTestDatabase } from "./helpers/test-database";
import { FakeShopStock } from "./helpers/fake-shop-stock";
import { LALAMOVE_FAILED_MESSAGE } from "../lib/orders/lalamove-failure";
import { customerNotifications, customers, orders, failedDeliveries, orderCancellations, orderLalamoveBookings, stockReservations, stockOutbox } from "../lib/db/schema";
import { createFailedDeliveries } from "../lib/orders/failed-deliveries";
import { createOrderStore } from "../lib/orders/orders";
import { createStockReservations } from "../lib/orders/stock-reservations";
const clients: Awaited<ReturnType<typeof createTestDatabase>>[] = [];
afterEach(async () => { for (const db of clients.splice(0)) await db.close(); });
afterEach(() => vi.unstubAllEnvs());
const staff = { staffId: "ana", staffName: "Ana Reyes" };
async function fixture() {
  const client = await createTestDatabase(); clients.push(client);
  const db = drizzle(client);
  await db.insert(customers).values({ id: "c1", firstName: "Maria", lastName: "Santos", fullName: "Maria Santos", email: "maria@example.com", contactNumber: "09171234567", marketingOptIn: false });
  const [order] = await db.insert(orders).values({ customerId: "c1", status: "dispatched", fulfillmentMethod: "delivery", paymentMethod: "cash-on-delivery", subtotalInCentavos: 10000 }).returning();
  const stock = new FakeShopStock();
  const reservationId = randomUUID();
  const line = { lineId: "size-1", productId: 101, quantity: 2, sizeId: 1, cartLineId: 1, priceInCentavos: 5000, deducted: true };
  await stock.move("reserve", reservationId, line); await stock.move("deduct", reservationId, line);
  await db.insert(stockReservations).values({ id: reservationId, customerId: "c1", customerName: "Maria Santos", orderId: order.id, state: "placed", lines: [line] });
  const service = createFailedDeliveries(db, stock);
  const input = { action: "record", attemptId: randomUUID(), reason: "Customer not home", customerMessage: "We will cancel and refund your order.", ...staff };
  return { db, order, stock, service, input };
}
test("an older attempt set to rebook (before 2026-12-07) still rebooks once, keeps dispatched and retains history", async () => {
  const { db, order, service, input } = await fixture();
  await db.insert(failedDeliveries).values({ id: input.attemptId, orderId: order.id, reason: "Customer not home", nextStep: "rebook", customerMessage: "Staff will rebook the courier.", staffId: "ana", staffName: "Ana Reyes" });
  expect(await db.select().from(orderCancellations)).toHaveLength(0);
  expect((await db.select().from(orders))[0].status).toBe("dispatched");
  const email = vi.fn(async () => {}); const audit = vi.fn(async () => {});
  const outbox = createStockReservations(db);
  await service.change(order.id, { action: "rebook", attemptId: input.attemptId, courier: { name: "Grab", trackingUrl: "https://grab.example/new", riderName: "Ben" }, ...staff });
  await service.change(order.id, { action: "rebook", attemptId: input.attemptId, courier: { name: "Grab", trackingUrl: "https://grab.example/new", riderName: "Ben" }, ...staff });
  expect((await db.select().from(orders))[0]).toMatchObject({ status: "dispatched", courier: "Grab", courierTrackingUrl: "https://grab.example/new", riderName: "Ben" });
  expect((await db.select().from(failedDeliveries))[0].reason).toBe(input.reason);
  await outbox.sendPending({ audit, email }); await outbox.sendPending({ audit, email });
  expect(email).toHaveBeenCalledTimes(1);
  expect(email).toHaveBeenCalledWith(expect.objectContaining({ body: expect.stringContaining("rebooked your delivery with Grab") }));
  expect(audit).not.toHaveBeenCalled();
});
test.each(["restock", "write-off"])("%s is idempotent and prevents rebooking disposed goods", async action => {
  const { db, order, service, input, stock } = await fixture();
  await service.change(order.id, input);
  await service.change(order.id, { action, attemptId: input.attemptId, ...staff });
  await service.change(order.id, { action, attemptId: input.attemptId, ...staff });
  expect(stock.remaining(101)).toBe(action === "restock" ? 50 : 48);
  const email = vi.fn(async () => {});
  await createStockReservations(db).sendPending({ audit: async () => {}, email });
  expect(email).toHaveBeenCalledTimes(2);
  expect(email).toHaveBeenCalledWith(expect.objectContaining({ body: expect.stringContaining("will not be sent again") }));
  await expect(service.change(order.id, { action: "rebook", attemptId: input.attemptId, courier: { name: "Grab", trackingUrl: "https://grab.example/new" }, ...staff })).rejects.toThrow("cannot be rebooked");
  await expect(createOrderStore(db).advance(order.id, { status: "delivered", deliveryPhotoFileId: "proof-1" })).rejects.toThrow("Handle the failed delivery");
  expect((await db.select().from(stockReservations))[0].lines[0].released).toBe(true);
  expect((await db.select().from(stockOutbox)).filter(event => event.kind === "audit" && event.key.startsWith(action === "restock" ? "delivery.restocked" : "writeoff.approved"))).toHaveLength(0);
});
test.each([
  ["Customer not home"], ["Wrong or incomplete address"], ["Refused the item"], ["Damaged in transit"],
])("%s goes straight to Approvals: one failure, one email and one cancellation waiting for a Manager, never rebooked", async (reason) => {
  const { db, order, service, input } = await fixture();
  // An older CREOMS still sends a next step; the reason decides it.
  const failed = { ...input, reason, nextStep: "rebook", customerMessage: "We'll cancel and refund your order." };
  await service.change(order.id, failed); await service.change(order.id, failed);
  expect(await db.select().from(failedDeliveries)).toEqual([expect.objectContaining({ reason, nextStep: "request-cancellation" })]);
  expect((await db.select().from(orders))[0].status).toBe("dispatched");
  const email = vi.fn(async () => {}); const audit = vi.fn(async () => {});
  const outbox = createStockReservations(db);
  await outbox.sendPending({ audit, email }); await outbox.sendPending({ audit, email });
  expect(email).toHaveBeenCalledTimes(1);
  expect(email).toHaveBeenCalledWith(expect.objectContaining({ body: expect.stringContaining("cancel and refund") }));
  // CREOMS records failed deliveries (failed_delivery.*); the storefront adds no second event (#841).
  expect(audit).not.toHaveBeenCalled();
  expect(await db.select().from(orderCancellations)).toEqual([expect.objectContaining({
    orderId: order.id, reason: `The delivery failed: ${reason}.`, actorType: "staff", actorId: "ana", actorName: "Ana Reyes",
    status: "waiting-manager", approvalStatus: "waiting-manager",
  })]);
  await expect(service.change(order.id, { action: "rebook", attemptId: input.attemptId, courier: { name: "Grab", trackingUrl: "https://grab.example/new" }, ...staff })).rejects.toThrow("cannot be rebooked");
});
test("Recipient unreachable opens no cancellation: the payment stays, one email points the Customer to their order", async () => {
  const { db, order, service, input } = await fixture();
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://shop.example");
  const failed = { ...input, reason: "Recipient unreachable", customerMessage: LALAMOVE_FAILED_MESSAGE };
  await service.change(order.id, failed); await service.change(order.id, failed);
  expect(await db.select().from(failedDeliveries)).toEqual([expect.objectContaining({ reason: "Recipient unreachable", nextStep: "request-cancellation" })]);
  expect(await db.select().from(orderCancellations)).toHaveLength(0);
  expect((await db.select().from(orders))[0].status).toBe("dispatched");
  const emails = (await db.select().from(stockOutbox)).filter(event => event.kind === "email");
  expect(emails).toHaveLength(1);
  expect(emails[0].payload).toMatchObject({ body: expect.stringContaining("nothing has been refunded"), button: { label: "View Order", link: expect.stringContaining(`order=${order.id}`) } });
  // The same bell as Lalamove's own report, once per attempt.
  expect(await db.select().from(customerNotifications)).toEqual([expect.objectContaining({
    idempotencyKey: `order.delivery-failed:${failed.attemptId}`, orderId: order.id, customerId: "c1", type: "order.delivery-failed",
    title: `We couldn't deliver Order #${order.id}`, body: LALAMOVE_FAILED_MESSAGE, link: `/profile/orders?order=${order.id}`,
  })]);
});

test("a failure that opens a cancellation sends no delivery-failed bell", async () => {
  const { db, order, service, input } = await fixture();
  await service.change(order.id, input);
  expect(await db.select().from(customerNotifications)).toHaveLength(0);
});
test("an unavailable restock fences a write-off and resumes with the same IMS references", async () => {
  const { db, order, service, input, stock } = await fixture();
  await service.change(order.id, input); stock.unavailable = true;
  await expect(service.change(order.id, { action: "restock", attemptId: input.attemptId, ...staff })).rejects.toThrow();
  await expect(service.change(order.id, { action: "write-off", attemptId: input.attemptId, ...staff })).rejects.toThrow("already changed");
  stock.unavailable = false;
  await service.change(order.id, { action: "restock", attemptId: input.attemptId, ...staff });
  expect((await db.select().from(failedDeliveries))[0].disposedAt).not.toBeNull();
});
test("refuses empty reasons, Customer choices, Pickup and Orders no longer dispatched", async () => {
  const { db, order, service, input } = await fixture();
  await expect(service.change(order.id, { ...input, reason: " " })).rejects.toThrow();
  await expect(service.change(order.id, { ...input, nextStep: "ask-customer" })).rejects.toThrow();
  await db.update(orders).set({ fulfillmentMethod: "pickup" }).where(eq(orders.id, order.id));
  await expect(service.change(order.id, input)).rejects.toThrow("dispatched Delivery");
  await db.update(orders).set({ status: "delivered", fulfillmentMethod: "delivery" }).where(eq(orders.id, order.id));
  await expect(service.change(order.id, input)).rejects.toThrow("dispatched Delivery");
});
test("a manual booking is marked delivered with the courier's link, not a photo; so is a live Lalamove booking", async () => {
  const { db, order } = await fixture();
  const store = createOrderStore(db);
  await expect(store.advance(order.id, { status: "delivered" })).rejects.toThrow("delivery link");
  await expect(store.advance(order.id, { status: "delivered", deliveryProofUrl: "http://grab.example/done" })).rejects.toThrow("https://");
  await expect(store.advance(order.id, { status: "delivered", deliveryProofUrl: "https://grab.example/done", deliveryPhotoFileId: "proof-1" })).rejects.toThrow("delivery link");
  expect(await store.advance(order.id, { status: "delivered", deliveryProofUrl: "https://grab.example/done" })).toMatchObject({ status: "delivered", deliveryProofUrl: "https://grab.example/done", deliveryPhotoFileId: null });

  const lalamove = await fixture();
  await lalamove.db.update(orders).set({ courier: "Lalamove" }).where(eq(orders.id, lalamove.order.id));
  await lalamove.db.insert(orderLalamoveBookings).values({ id: "LL1", orderId: lalamove.order.id, status: "ON_GOING", priceInCentavos: 10500, bookedById: "s1", bookedByName: "Ana" });
  // Staff may mark it by hand before Lalamove reports Completed (owner's decision, 2026-12-08).
  expect(await createOrderStore(lalamove.db).advance(lalamove.order.id, { status: "delivered", deliveryProofUrl: "https://share.lalamove.com/x" }))
    .toMatchObject({ status: "delivered", deliveryProofUrl: "https://share.lalamove.com/x" });
});
