import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { LalamoveClient } from "../lib/couriers/lalamove";
import { customers, orderCancelRequests, orderLalamoveBookings, orders } from "../lib/db/schema";
import { cancelStaleBookings, closeRejectedBooking, STALE_BOOKING_MINUTES } from "../lib/orders/lalamove-stale";
import { createTestDatabase } from "./helpers/test-database";

/** A booking Lalamove left "finding a rider" (its portal may say Rejected) is cancelled and the Order goes back to To ship. */
const clients: Awaited<ReturnType<typeof createTestDatabase>>[] = [];
afterEach(async () => { for (const client of clients.splice(0)) await client.close(); });

const now = new Date("2026-12-07T14:30:00Z");
const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000);

async function fixture() {
  const client = await createTestDatabase(); clients.push(client);
  const db = drizzle(client);
  await db.insert(customers).values({ id: "c1", firstName: "Maria", lastName: "Cruz", fullName: "Maria Cruz", email: "c1@example.com", contactNumber: "09171234560", marketingOptIn: false });
  return db;
}
type Db = Awaited<ReturnType<typeof fixture>>;

async function dispatched(db: Db, bookingId: string, bookedAt: Date, status = "ASSIGNING_DRIVER", driverId: string | null = null) {
  const [order] = await db.insert(orders).values({
    customerId: "c1", status: "dispatched", fulfillmentMethod: "delivery", paymentMethod: "gcash", subtotalInCentavos: 50000,
    totalInCentavos: 59300, paidAt: new Date(), courier: "Lalamove", courierTrackingUrl: "https://share.sandbox.lalamove.com/x",
  }).returning();
  await db.insert(orderLalamoveBookings).values({
    id: bookingId, orderId: order.id, status, driverId, priceInCentavos: 9300, bookedById: "s1", bookedByName: "Mark", createdAt: bookedAt,
  });
  return order;
}

/** Lalamove keeps each booking at the status given until the shop cancels it. */
function lalamove(statuses: Record<string, string>, options: { refuse?: boolean; driverId?: string } = {}) {
  const client = {
    getOrder: vi.fn(async (id: string) => ({
      orderId: id, status: statuses[id], shareLink: "https://share.sandbox.lalamove.com/x", priceInCentavos: 9300,
      driverId: options.driverId ?? null, stops: [],
    })),
    getDriver: vi.fn(async () => ({ name: null, phone: null, plate: null, photo: null, location: null })),
    cancelOrder: vi.fn(async (id: string) => {
      if (options.refuse) throw new Error("Lalamove refused the cancellation");
      statuses[id] = "CANCELED";
    }),
  };
  return client as unknown as LalamoveClient & { [K in keyof typeof client]: ReturnType<typeof vi.fn> };
}

const orderOf = async (db: Db, id: number) => (await db.select().from(orders).where(eq(orders.id, id)))[0];

describe("cancelStaleBookings", () => {
  test("a booking finding a rider past the wait is cancelled and the Order goes back to To ship", async () => {
    const db = await fixture();
    const order = await dispatched(db, "LL1", minutesAgo(STALE_BOOKING_MINUTES + 1));
    const client = lalamove({ LL1: "ASSIGNING_DRIVER" });

    expect(await cancelStaleBookings(db as never, client, now)).toEqual([expect.objectContaining({ orderId: order.id, released: true })]);
    expect(client.cancelOrder).toHaveBeenCalledWith("LL1");
    const after = await orderOf(db, order.id);
    expect(after).toMatchObject({ status: "preparing", courier: null, courierTrackingUrl: null, riderName: null });
    const [booking] = await db.select().from(orderLalamoveBookings).where(eq(orderLalamoveBookings.id, "LL1"));
    expect(booking.status).toBe("CANCELED");
    expect(booking.noRiderAt).not.toBeNull();

    // The Order is back in To ship: the next run finds nothing to cancel.
    client.getOrder.mockClear();
    expect(await cancelStaleBookings(db as never, client, now)).toEqual([]);
    expect(client.getOrder).not.toHaveBeenCalled();
    expect(client.cancelOrder).toHaveBeenCalledTimes(1);
  });

  test("a booking younger than the wait is left alone", async () => {
    const db = await fixture();
    const order = await dispatched(db, "LL1", minutesAgo(STALE_BOOKING_MINUTES - 1));
    const client = lalamove({ LL1: "ASSIGNING_DRIVER" });
    expect(await cancelStaleBookings(db as never, client, now)).toEqual([]);
    expect(client.getOrder).not.toHaveBeenCalled();
    expect((await orderOf(db, order.id)).status).toBe("dispatched");
  });

  test("a booking with a rider, or with the rider on the way, is never cancelled", async () => {
    const db = await fixture();
    const withRider = await dispatched(db, "LL1", minutesAgo(60), "ASSIGNING_DRIVER", "D1");
    const onTheWay = await dispatched(db, "LL2", minutesAgo(60), "ON_GOING", "D2");
    const client = lalamove({ LL1: "ASSIGNING_DRIVER", LL2: "ON_GOING" });
    expect(await cancelStaleBookings(db as never, client, now)).toEqual([]);
    expect(client.cancelOrder).not.toHaveBeenCalled();
    expect((await orderOf(db, withRider.id)).status).toBe("dispatched");
    expect((await orderOf(db, onTheWay.id)).status).toBe("dispatched");
  });

  test("a rider found since the last save is applied, not cancelled", async () => {
    const db = await fixture();
    const order = await dispatched(db, "LL1", minutesAgo(60));
    const client = lalamove({ LL1: "ON_GOING" }, { driverId: "D1" });
    await cancelStaleBookings(db as never, client, now);
    expect(client.cancelOrder).not.toHaveBeenCalled();
    expect((await orderOf(db, order.id)).status).toBe("dispatched");
  });

  test("a cancel Lalamove refuses leaves the Order dispatched for the next run", async () => {
    const db = await fixture();
    const order = await dispatched(db, "LL1", minutesAgo(60));
    const client = lalamove({ LL1: "ASSIGNING_DRIVER" }, { refuse: true });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await cancelStaleBookings(db as never, client, now)).toEqual([]);
    expect((await orderOf(db, order.id)).status).toBe("dispatched");
  });

  test("an Order with a waiting cancel request is left for the Manager", async () => {
    const db = await fixture();
    const order = await dispatched(db, "LL1", minutesAgo(60));
    await db.insert(orderCancelRequests).values({ id: crypto.randomUUID(), orderId: order.id, reason: "Changed my mind", status: "waiting", requestedById: "s1", requestedByName: "Mark" } as never);
    const client = lalamove({ LL1: "ASSIGNING_DRIVER" });
    expect(await cancelStaleBookings(db as never, client, now)).toEqual([]);
    expect(client.cancelOrder).not.toHaveBeenCalled();
  });

  test("only the Order's latest booking counts", async () => {
    const db = await fixture();
    const order = await dispatched(db, "LL1", minutesAgo(90));
    await db.update(orderLalamoveBookings).set({ status: "CANCELED" }).where(eq(orderLalamoveBookings.id, "LL1"));
    await db.insert(orderLalamoveBookings).values({ id: "LL2", orderId: order.id, status: "ASSIGNING_DRIVER", priceInCentavos: 9300, bookedById: "s1", bookedByName: "Mark", createdAt: minutesAgo(5) });
    const client = lalamove({ LL1: "CANCELED", LL2: "ASSIGNING_DRIVER" });
    expect(await cancelStaleBookings(db as never, client, now)).toEqual([]);
    expect(client.cancelOrder).not.toHaveBeenCalled();
  });
});

describe("closeRejectedBooking (the webhook)", () => {
  test("the second rider rejecting sends the Order back to To ship at once, though the API still reads ASSIGNING_DRIVER", async () => {
    const db = await fixture();
    const order = await dispatched(db, "LL1", minutesAgo(1));
    const client = lalamove({ LL1: "ASSIGNING_DRIVER" });

    expect(await closeRejectedBooking(db as never, client, "LL1", "REJECTED")).toEqual(expect.objectContaining({ orderId: order.id, released: true }));
    expect(client.cancelOrder).toHaveBeenCalledWith("LL1");
    expect(await orderOf(db, order.id)).toMatchObject({ status: "preparing", courier: null, courierTrackingUrl: null });

    // A replayed webhook finds the booking closed already: nothing is cancelled twice.
    expect(await closeRejectedBooking(db as never, client, "LL1", "REJECTED")).toBeNull();
    expect(client.cancelOrder).toHaveBeenCalledTimes(1);
  });

  test("a status that is not an end does nothing here", async () => {
    const db = await fixture();
    await dispatched(db, "LL1", minutesAgo(1));
    const client = lalamove({ LL1: "ASSIGNING_DRIVER" });
    expect(await closeRejectedBooking(db as never, client, "LL1", "ON_GOING")).toBeNull();
    expect(client.getOrder).not.toHaveBeenCalled();
  });

  test("a booking that already has a rider is never cancelled by a webhook", async () => {
    const db = await fixture();
    const order = await dispatched(db, "LL1", minutesAgo(1), "ON_GOING", "D1");
    const client = lalamove({ LL1: "ON_GOING" });
    expect(await closeRejectedBooking(db as never, client, "LL1", "REJECTED")).toBeNull();
    expect(client.cancelOrder).not.toHaveBeenCalled();
    expect((await orderOf(db, order.id)).status).toBe("dispatched");
  });

  test("an unknown booking is ignored", async () => {
    const db = await fixture();
    const client = lalamove({});
    expect(await closeRejectedBooking(db as never, client, "NOPE", "REJECTED")).toBeNull();
    expect(client.getOrder).not.toHaveBeenCalled();
  });
});
