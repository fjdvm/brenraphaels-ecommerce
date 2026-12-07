import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { LalamoveClient } from "../lib/couriers/lalamove";
import { customerNotifications, customers, orderCancelRequests, orderLalamoveBookings, orders } from "../lib/db/schema";
import { reconcileLalamoveBookings, reconcileShopWide, resetShopWideReconcile } from "../lib/orders/lalamove-reconcile";
import { createTestDatabase } from "./helpers/test-database";

/** A Lalamove delivery completed while its webhook was missed reaches Completed when a person opens a page. */
const clients: Awaited<ReturnType<typeof createTestDatabase>>[] = [];
afterEach(async () => { for (const client of clients.splice(0)) await client.close(); });
beforeEach(() => resetShopWideReconcile());

const completedAt = new Date("2026-12-07T08:00:00Z");

async function fixture() {
  const client = await createTestDatabase(); clients.push(client);
  const db = drizzle(client);
  for (const [index, id] of ["c1", "c2"].entries()) {
    await db.insert(customers).values({ id, firstName: "Maria", lastName: id, fullName: `Maria ${id}`, email: `${id}@example.com`, contactNumber: `0917123456${index}`, marketingOptIn: false });
  }
  return db;
}

async function dispatched(db: Awaited<ReturnType<typeof fixture>>, customerId: string, bookingId: string, bookingStatus = "PICKED_UP") {
  const [order] = await db.insert(orders).values({
    customerId, status: "dispatched", fulfillmentMethod: "delivery", paymentMethod: "gcash", subtotalInCentavos: 50000,
    totalInCentavos: 59300, paidAt: new Date(), courier: "Lalamove", courierTrackingUrl: "https://share.sandbox.lalamove.com/x",
  }).returning();
  await db.insert(orderLalamoveBookings).values({ id: bookingId, orderId: order.id, status: bookingStatus, priceInCentavos: 9300, bookedById: "s1", bookedByName: "Mark" });
  return order;
}

/** Lalamove reports each booking with the status given; COMPLETED comes with its proof of delivery. */
function lalamove(statuses: Record<string, string>) {
  return {
    getOrder: vi.fn(async (id: string) => ({
      orderId: id, status: statuses[id], shareLink: "https://share.sandbox.lalamove.com/x", priceInCentavos: 9300, driverId: null,
      stops: [
        { lat: 14.6, lng: 121.1, address: "Store", pod: null },
        { lat: 14.57, lng: 121.08, address: "1 Rizal St", pod: statuses[id] === "COMPLETED" ? { status: "DELIVERED", image: "https://pod.lalamove.com/1.jpg", deliveredAt: completedAt } : null },
      ],
    })),
    getDriver: vi.fn(),
  } as unknown as LalamoveClient & { getOrder: ReturnType<typeof vi.fn> };
}

const statusOf = async (db: Awaited<ReturnType<typeof fixture>>, id: number) => (await db.select().from(orders).where(eq(orders.id, id)))[0].status;

describe("reconcileLalamoveBookings", () => {
  test("a booking Lalamove completed marks the Order delivered once, with one notification", async () => {
    const db = await fixture();
    const order = await dispatched(db, "c1", "LL1");
    const client = lalamove({ LL1: "COMPLETED" });

    expect(await reconcileLalamoveBookings(db as never, client)).toEqual([expect.objectContaining({ orderId: order.id, delivered: true })]);
    expect(await statusOf(db, order.id)).toBe("delivered");
    expect(await db.select().from(customerNotifications)).toHaveLength(1);

    // The Order is delivered now: a second check does not even ask Lalamove.
    client.getOrder.mockClear();
    expect(await reconcileLalamoveBookings(db as never, client)).toEqual([]);
    expect(client.getOrder).not.toHaveBeenCalled();
  });

  test("a booking still under way is read but returns nothing, so no refresh is signalled", async () => {
    const db = await fixture();
    const order = await dispatched(db, "c1", "LL1");
    expect(await reconcileLalamoveBookings(db as never, lalamove({ LL1: "PICKED_UP" }))).toEqual([]);
    expect(await statusOf(db, order.id)).toBe("dispatched");
  });

  test("a Customer's check reads only their own Orders", async () => {
    const db = await fixture();
    const mine = await dispatched(db, "c1", "LL1");
    const theirs = await dispatched(db, "c2", "LL2");
    const client = lalamove({ LL1: "COMPLETED", LL2: "COMPLETED" });

    await reconcileLalamoveBookings(db as never, client, { customerId: "c1" });
    expect(client.getOrder).toHaveBeenCalledTimes(1);
    expect(await statusOf(db, mine.id)).toBe("delivered");
    expect(await statusOf(db, theirs.id)).toBe("dispatched");
    // An Order id of another Customer's is ignored even when named.
    expect(await reconcileLalamoveBookings(db as never, client, { customerId: "c1", orderIds: [theirs.id] })).toEqual([]);
    expect(await statusOf(db, theirs.id)).toBe("dispatched");
  });

  test("a booking that ended without a rider is never read again", async () => {
    const db = await fixture();
    await dispatched(db, "c1", "LL1", "EXPIRED");
    const client = lalamove({ LL1: "EXPIRED" });
    expect(await reconcileLalamoveBookings(db as never, client)).toEqual([]);
    expect(client.getOrder).not.toHaveBeenCalled();
  });

  test("a completion held back by a waiting cancel request applies once a Manager declines the request", async () => {
    const db = await fixture();
    const order = await dispatched(db, "c1", "LL1");
    await db.insert(orderCancelRequests).values({ id: "r1", orderId: order.id, reason: "Changed my mind", status: "waiting", requestedById: "c1", requestedByName: "Maria c1" });
    const client = lalamove({ LL1: "COMPLETED" });

    // Held back: the booking is saved as COMPLETED, the Order stays dispatched.
    expect(await reconcileLalamoveBookings(db as never, client)).toEqual([expect.objectContaining({ delivered: false })]);
    expect(await statusOf(db, order.id)).toBe("dispatched");
    // Nothing changed on the next open: nothing returned, so nothing refreshes.
    expect(await reconcileLalamoveBookings(db as never, client)).toEqual([]);

    await db.update(orderCancelRequests).set({ status: "declined" }).where(eq(orderCancelRequests.id, "r1"));
    expect(await reconcileLalamoveBookings(db as never, client)).toEqual([expect.objectContaining({ delivered: true })]);
    expect(await statusOf(db, order.id)).toBe("delivered");
  });

  test("Lalamove down: the Order stays as it was and the others are still checked", async () => {
    const db = await fixture();
    const failing = await dispatched(db, "c1", "LL1");
    const other = await dispatched(db, "c1", "LL2");
    const client = lalamove({ LL2: "COMPLETED" });
    client.getOrder.mockImplementation(async (id: string) => {
      if (id === "LL1") throw new Error("down");
      return { orderId: id, status: "COMPLETED", shareLink: null, priceInCentavos: 9300, driverId: null, stops: [] };
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await reconcileLalamoveBookings(db as never, client);
    expect(await statusOf(db, failing.id)).toBe("dispatched");
    expect(await statusOf(db, other.id)).toBe("delivered");
  });
});

describe("reconcileShopWide", () => {
  test("runs at most once a minute", async () => {
    const db = await fixture();
    await dispatched(db, "c1", "LL1");
    const client = lalamove({ LL1: "PICKED_UP" });
    expect(await reconcileShopWide(db as never, client, 1_000_000)).toEqual([]);
    expect(await reconcileShopWide(db as never, client, 1_030_000)).toBeNull();
    expect(client.getOrder).toHaveBeenCalledTimes(1);
    expect(await reconcileShopWide(db as never, client, 1_061_000)).toEqual([]);
    expect(client.getOrder).toHaveBeenCalledTimes(2);
  });
});
