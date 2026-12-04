import { drizzle } from "drizzle-orm/pglite";
import { afterEach, describe, expect, test, vi } from "vitest";

import { createTestDatabase } from "./helpers/test-database";
import { uniqueContactNumber } from "./helpers/contact-number";
import { customers, orderDeliveryAddresses, orders } from "../lib/db/schema";
import { orderDeliveryRoute } from "../lib/orders/delivery-route";
import { storeLocation } from "../lib/site/store-info";

const clients: { close(): Promise<void> }[] = [];
afterEach(async () => { await Promise.all(clients.splice(0).map((client) => client.close())); });

async function fixture(pin: boolean) {
  const client = await createTestDatabase(); clients.push(client);
  const db = drizzle(client);
  await db.insert(customers).values({ id: "c1", firstName: "Maria", lastName: "Santos", fullName: "Maria Santos", email: "c1@example.com", contactNumber: uniqueContactNumber(), marketingOptIn: false });
  const [order] = await db.insert(orders).values({
    customerId: "c1", status: "dispatched", fulfillmentMethod: "delivery", paymentMethod: "cash-on-delivery", subtotalInCentavos: 50000, courier: "Lalamove",
  }).returning();
  await db.insert(orderDeliveryAddresses).values({ orderId: order.id, label: "Home", street: "10 Main St", barangay: "San Jose", city: "Antipolo", province: "Rizal", postalCode: "1870", country: "Philippines", latitude: pin ? 14.6 : null, longitude: pin ? 121.1 : null });
  return { db, order };
}

const roads = vi.fn(async (points: { lat: number; lng: number }[]) => ({ line: points.map((p) => [p.lat, p.lng] as [number, number]), distanceMeters: 9000, durationSeconds: 900, approximate: false }));

describe("an Order's shop-to-pin route (#842)", () => {
  test("follows the roads from the shop to the checkout pin", async () => {
    const { db, order } = await fixture(true);
    const found = await orderDeliveryRoute(db as never, order.id, roads);
    expect(roads).toHaveBeenCalledWith([storeLocation, { lat: 14.6, lng: 121.1 }]);
    expect(found?.route).toMatchObject({ approximate: false, distanceMeters: 9000 });
  });

  test("falls back to a straight, approximate line when the roads cannot be read", async () => {
    const { db, order } = await fixture(true);
    const found = await orderDeliveryRoute(db as never, order.id, async () => { throw new Error("down"); });
    expect(found?.route).toMatchObject({ approximate: true, line: [[storeLocation.lat, storeLocation.lng], [14.6, 121.1]] });
  });

  test("has no route without a checkout pin, and nothing for an unknown Order", async () => {
    const { db, order } = await fixture(false);
    expect(await orderDeliveryRoute(db as never, order.id, roads)).toEqual({ route: null });
    expect(await orderDeliveryRoute(db as never, order.id + 1000, roads)).toBeUndefined();
  });
});
