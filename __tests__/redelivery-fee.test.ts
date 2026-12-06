import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { LalamoveClient } from "../lib/couriers/lalamove";
import { customers, failedDeliveries, orderCancellations, orderDeliveryAddresses, orderLalamoveBookings, orderLines, orderRedeliveryFees, orders, stockOutbox } from "../lib/db/schema";
import { createOrderCancellations } from "../lib/orders/cancellations";
import { applyLalamoveEvent, bookLalamove } from "../lib/orders/lalamove-booking";
import { FAILED_DELIVERY_REFUND_REASON } from "../lib/orders/lalamove-failure";
import { applyRedeliveryInvoice, isRedeliveryExternalId, refreshRedeliveryFee, requestRedeliveryFee } from "../lib/orders/redelivery-fee";
import type { XenditClient, XenditInvoice } from "../lib/payments/xendit";
import { createTestDatabase } from "./helpers/test-database";

const clients: Awaited<ReturnType<typeof createTestDatabase>>[] = [];
afterEach(async () => { for (const client of clients.splice(0)) await client.close(); });

const staff = { staffId: "m1", staffName: "Ana Reyes" };
const now = new Date("2026-12-06T13:00:00Z");

function fakeLalamove(price = 14400) {
  let booked = 0;
  return {
    quote: vi.fn(async () => ({ quotationId: "q1", priceInCentavos: price, expiresAt: new Date(), stopIds: ["a", "b"] as [string, string] })),
    placeOrder: vi.fn(async () => ({ orderId: `LL${++booked}`, status: "ASSIGNING_DRIVER", shareLink: `https://share.sandbox.lalamove.com/${booked}`, priceInCentavos: price, driverId: null })),
    getOrder: vi.fn(async (id: string) => ({
      orderId: id, status: "PICKED_UP", shareLink: "https://share.sandbox.lalamove.com/1", priceInCentavos: price, driverId: "d1",
      stops: [{ lat: null, lng: null, address: "Store", pod: null }, { lat: null, lng: null, address: "Home", pod: { status: "FAILED", image: null, deliveredAt: null, failedAt: now } }],
    })),
    getDriver: vi.fn(async () => ({ name: "Juan Dela Cruz", phone: "+639181234567", plate: "ABC 1234" })),
    cancelOrder: vi.fn(), setWebhook: vi.fn(),
  } as unknown as LalamoveClient & Record<"quote" | "placeOrder", ReturnType<typeof vi.fn>>;
}

const invoice = (patch: Partial<XenditInvoice>): XenditInvoice => ({
  id: "inv_9", externalId: "redeliver-1-1", status: "PENDING", amountInCentavos: 14400, invoiceUrl: "https://checkout-staging.xendit.co/web/inv_9",
  expiresAt: new Date(now.getTime() + 86_400_000), paidAt: null, paidAmountInCentavos: null, paymentChannel: null, ...patch,
});

function fakeXendit() {
  return {
    createInvoice: vi.fn(async (input: { externalId?: string; amountInCentavos: number; expiresAt: Date }) => invoice({ id: `inv_${input.externalId}`, externalId: input.externalId!, amountInCentavos: input.amountInCentavos, expiresAt: input.expiresAt })),
    getInvoice: vi.fn(),
  } as unknown as XenditClient & Record<"createInvoice" | "getInvoice", ReturnType<typeof vi.fn>>;
}

/** A paid Delivery Order that Lalamove picked up and could not deliver. */
async function failedOrder() {
  const client = await createTestDatabase(); clients.push(client);
  const db = drizzle(client);
  await db.insert(customers).values({ id: "c1", firstName: "Maria", lastName: "Santos", fullName: "Maria Santos", email: "maria@example.com", contactNumber: "09171234567", marketingOptIn: false });
  const [order] = await db.insert(orders).values({
    customerId: "c1", status: "preparing", fulfillmentMethod: "delivery", paymentMethod: "gcash", subtotalInCentavos: 50000,
    deliveryFeeInCentavos: 9300, totalInCentavos: 59300, paidAt: new Date(),
  }).returning();
  await db.insert(orderLines).values({ orderId: order.id, productName: "Ube Jam", sizeLabel: "250 g", priceInCentavos: 25000, quantity: 2 });
  await db.insert(orderDeliveryAddresses).values({ orderId: order.id, label: "Home", street: "1 Rizal St", barangay: "San Roque", city: "Antipolo", province: "Rizal", postalCode: "1870", country: "Philippines", latitude: 14.57, longitude: 121.08 });
  const lalamove = fakeLalamove();
  await bookLalamove(db, lalamove, order.id, staff);
  await db.update(orders).set({ status: "dispatched", courier: "Lalamove", courierTrackingUrl: "https://share.sandbox.lalamove.com/1" }).where(eq(orders.id, order.id));
  await db.update(orderLalamoveBookings).set({ status: "PICKED_UP" });
  expect(await applyLalamoveEvent(db, lalamove, "LL1")).toMatchObject({ failed: true });
  return { db, order, lalamove };
}

describe("redelivery fee", () => {
  test("a Manager sends one Xendit pay link for a fresh quote; a second click gets the same link", async () => {
    const { db, order, lalamove } = await failedOrder();
    const xendit = fakeXendit();
    const fee = await requestRedeliveryFee(db, lalamove, xendit, order.id, { ...staff, returnUrl: "https://shop/profile/orders", now });
    expect(fee).toMatchObject({ amountInCentavos: 14400, status: "waiting", replayed: false, requestedByName: "Ana Reyes" });
    expect(xendit.createInvoice.mock.calls[0][0]).toMatchObject({ externalId: `redeliver-${order.id}-1`, amountInCentavos: 14400, paymentMethod: "gcash" });
    expect(isRedeliveryExternalId(`redeliver-${order.id}-1`)).toBe(true);
    expect(await requestRedeliveryFee(db, lalamove, xendit, order.id, { ...staff, returnUrl: "x", now })).toMatchObject({ id: fee.id, replayed: true });
    expect(xendit.createInvoice).toHaveBeenCalledTimes(1);
    expect((await db.select().from(stockOutbox)).filter((row) => row.key === `redelivery-fee:${fee.id}:email`)).toHaveLength(1);
  });

  test("an expired link can be sent again, and the old one is kept as expired", async () => {
    const { db, order, lalamove } = await failedOrder();
    const xendit = fakeXendit();
    await requestRedeliveryFee(db, lalamove, xendit, order.id, { ...staff, returnUrl: "x", now });
    const later = new Date(now.getTime() + 25 * 3_600_000);
    const second = await requestRedeliveryFee(db, lalamove, xendit, order.id, { ...staff, returnUrl: "x", now: later });
    expect(second.replayed).toBe(false);
    expect((await db.select().from(orderRedeliveryFees)).map((row) => row.status).sort()).toEqual(["expired", "waiting"]);
  });

  test("Xendit's PAID clears the failed delivery for a rebook, once; a rebook before payment is refused", async () => {
    const { db, order, lalamove } = await failedOrder();
    await expect(bookLalamove(db, lalamove, order.id, staff)).rejects.toThrow("hasn't paid the redelivery fee");
    const fee = await requestRedeliveryFee(db, lalamove, fakeXendit(), order.id, { ...staff, returnUrl: "x", now });
    const [saved] = await db.select().from(orderRedeliveryFees);
    const paid = invoice({ id: saved.xenditInvoiceId, externalId: saved.externalId, status: "PAID", paidAt: now, paidAmountInCentavos: 14400 });
    expect(await applyRedeliveryInvoice(db, paid)).toEqual({ kind: "paid", orderId: order.id });
    expect(await applyRedeliveryInvoice(db, paid)).toEqual({ kind: "replayed", orderId: order.id });
    const [attempt] = await db.select().from(failedDeliveries);
    expect(attempt.nextStep).toBe("rebook");
    await expect(requestRedeliveryFee(db, lalamove, fakeXendit(), order.id, { ...staff, returnUrl: "x", now })).rejects.toThrow("already paid");

    // Staff book a new rider: a second booking, the Order's link moves to it, and the failed delivery is closed.
    const rebook = await bookLalamove(db, lalamove, order.id, staff);
    expect(rebook).toMatchObject({ lalamoveOrderId: "LL2", replayed: false });
    const [row] = await db.select().from(orders).where(eq(orders.id, order.id));
    expect(row).toMatchObject({ status: "dispatched", courierTrackingUrl: "https://share.sandbox.lalamove.com/2", riderName: null });
    const [closed] = await db.select().from(failedDeliveries);
    expect(closed.rebookedAt).toBeInstanceOf(Date);
    expect(fee.status).toBe("waiting");
  });

  test("a waiting fee is read back from Xendit when CREOMS opens the Order", async () => {
    const { db, order, lalamove } = await failedOrder();
    await requestRedeliveryFee(db, lalamove, fakeXendit(), order.id, { ...staff, returnUrl: "x", now });
    const [saved] = await db.select().from(orderRedeliveryFees);
    const xendit = fakeXendit();
    xendit.getInvoice.mockResolvedValue(invoice({ id: saved.xenditInvoiceId, externalId: saved.externalId, status: "PAID", paidAt: now }));
    expect(await refreshRedeliveryFee(db, xendit, order.id)).toMatchObject({ paid: true, fee: { status: "paid" } });
  });

  test("a waiting or paid fee means the Customer chose a redelivery; a refund request first blocks the fee", async () => {
    const withFee = await failedOrder();
    await requestRedeliveryFee(withFee.db, withFee.lalamove, fakeXendit(), withFee.order.id, { ...staff, returnUrl: "x", now });
    await expect(createOrderCancellations(withFee.db as never).request(withFee.order.id, { reason: FAILED_DELIVERY_REFUND_REASON }, { type: "customer", id: "c1", name: "Maria Santos" }))
      .rejects.toThrow("can't be cancelled here");

    const refundFirst = await failedOrder();
    await refundFirst.db.insert(orderCancellations).values({ id: "req-1", orderId: refundFirst.order.id, reason: FAILED_DELIVERY_REFUND_REASON, actorType: "customer", actorId: "c1", actorName: "Maria Santos" });
    await expect(requestRedeliveryFee(refundFirst.db, refundFirst.lalamove, fakeXendit(), refundFirst.order.id, { ...staff, returnUrl: "x", now })).rejects.toThrow("cancellation was already asked for");
  });
});
