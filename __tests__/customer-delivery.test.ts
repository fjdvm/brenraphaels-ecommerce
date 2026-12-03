import { drizzle } from "drizzle-orm/pglite";
import { afterEach, describe, expect, test, vi } from "vitest";

import { createTestDatabase } from "./helpers/test-database";
import { uniqueContactNumber } from "./helpers/contact-number";
import { customers, orderDeliveryAddresses, orderLalamoveBookings, orderLines, orders } from "../lib/db/schema";
import { customerDeliveryDetails } from "../lib/orders/customer-delivery";
import type { LalamoveClient } from "../lib/couriers/lalamove";

const clients: { close(): Promise<void> }[] = [];
afterEach(async () => { await Promise.all(clients.splice(0).map((client) => client.close())); });

async function fixture(courier: "Lalamove" | "Grab") {
  const client = await createTestDatabase(); clients.push(client);
  const db = drizzle(client);
  for (const id of ["c1", "c2"]) await db.insert(customers).values({ id, firstName: "Maria", lastName: "Santos", fullName: "Maria Santos", email: `${id}@example.com`, contactNumber: uniqueContactNumber(), marketingOptIn: false });
  const [order] = await db.insert(orders).values({
    customerId: "c1", status: "dispatched", fulfillmentMethod: "delivery", paymentMethod: "gcash", subtotalInCentavos: 50000, deliveryFeeInCentavos: 9000,
    totalInCentavos: 59000, paidAt: new Date("2026-12-01T01:00:00Z"), packedAt: new Date("2026-12-01T02:00:00Z"),
    courier, courierTrackingUrl: "https://share.lalamove.com/?PH1", riderName: "Ben", riderPlate: "XYZ 9", riderPhone: "09170000000",
  }).returning();
  await db.insert(orderLines).values({ orderId: order.id, productName: "Ube Jam", sizeLabel: "250g", priceInCentavos: 25000, quantity: 2 });
  await db.insert(orderDeliveryAddresses).values({ orderId: order.id, label: "Home", street: "10 Main St", barangay: "San Jose", city: "Antipolo", province: "Rizal", postalCode: "1870", country: "Philippines", latitude: 14.6, longitude: 121.1 });
  if (courier === "Lalamove") await db.insert(orderLalamoveBookings).values({ id: "LLM1", orderId: order.id, status: "ON_GOING", priceInCentavos: 9000, bookedById: "ana", bookedByName: "Ana" });
  return { db, order };
}

const lalamove = {
  getOrder: async () => ({ orderId: "LLM1", status: "PICKED_UP", shareLink: "https://share.lalamove.com/?PH1", priceInCentavos: 9000, driverId: "d1",
    stops: [{ lat: 14.5664, lng: 121.1667, address: "Shop", pod: null }, { lat: 14.6, lng: 121.1, address: "Home", pod: null }] }),
  getDriver: async () => ({ name: "Juan Dela Cruz", phone: "+639171234567", plate: "ABC 1234", photo: "https://img.lalamove.com/r.jpg", location: { lat: 14.58, lng: 121.13, updatedAt: new Date("2026-12-01T03:00:00Z") } }),
} as unknown as LalamoveClient;

describe("the Customer's delivery details (#842)", () => {
  test("Lalamove's live page is offered only while the booking runs and the Order is not delivered", async () => {
    const { db, order } = await fixture("Lalamove");
    const ended = { ...lalamove, getOrder: async () => ({ ...(await lalamove.getOrder("LLM1")), status: "EXPIRED" }) } as LalamoveClient;
    expect((await customerDeliveryDetails(db as never, "c1", order.id, { lalamove: ended, route: async () => null }))?.liveMapUrl).toBeNull();
    await db.update(orders).set({ status: "delivered", deliveredAt: new Date() });
    expect((await customerDeliveryDetails(db as never, "c1", order.id, { lalamove, route: async () => null }))?.liveMapUrl).toBeNull();
  });

  test("only the Customer's own Order is returned", async () => {
    const { db, order } = await fixture("Grab");
    expect(await customerDeliveryDetails(db as never, "c2", order.id, { lalamove: null })).toBeNull();
  });

  test("a Lalamove delivery shows the live rider, the road route from the rider to the drop-off, and the Order", async () => {
    const { db, order } = await fixture("Lalamove");
    const route = vi.fn(async (points: { lat: number; lng: number }[]) => ({ line: points.map((p) => [p.lat, p.lng] as [number, number]), distanceMeters: 5000, durationSeconds: 600, approximate: false }));
    const details = await customerDeliveryDetails(db as never, "c1", order.id, { lalamove, route });
    expect(route).toHaveBeenCalledWith([{ lat: 14.58, lng: 121.13 }, { lat: 14.6, lng: 121.1 }]);
    expect(details).toMatchObject({
      courierStatus: "PICKED_UP", live: true, liveMapUrl: "https://share.lalamove.com/?PH1",
      rider: { name: "Juan Dela Cruz", plate: "ABC 1234", photo: "https://img.lalamove.com/r.jpg", location: { lat: 14.58, lng: 121.13 } },
      route: { approximate: false }, dropOff: { lat: 14.6, lng: 121.1 },
      lines: [{ product: "Ube Jam", size: "250g", quantity: 2, priceInCentavos: 25000 }], totalInCentavos: 59000, paid: true,
      address: "10 Main St, San Jose, Antipolo, Rizal",
    });
    expect(details!.timeline.find((step) => step.key === "picked-up")?.done).toBe(true);
  });

  test("a manual booking shows the rider Staff entered and the shop-to-drop-off route", async () => {
    const { db, order } = await fixture("Grab");
    const route = vi.fn(async () => null);
    const details = await customerDeliveryDetails(db as never, "c1", order.id, { lalamove: null, route });
    expect(details).toMatchObject({ courierStatus: null, live: false, liveMapUrl: null, rider: { name: "Ben", plate: "XYZ 9", phone: "09170000000", photo: null } });
    expect(route).toHaveBeenCalledWith([expect.objectContaining({ lat: expect.any(Number) }), { lat: 14.6, lng: 121.1 }]);
  });
});
