import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { FakeShopStock } from "./helpers/fake-shop-stock";
import { cartLines, customers, orders, products, sizes } from "../lib/db/schema";
import { createCartStore } from "../lib/orders/cart";
import { codAllowed, COD_LIMIT_IN_CENTAVOS, COD_OVER_LIMIT_MESSAGE } from "../lib/orders/cod-limit";
import { deliveryAreaOptions, isInDeliveryArea, OUTSIDE_DELIVERY_AREA_MESSAGE } from "../lib/orders/delivery-area";
import { createOrderStore, type PlaceOrderInput } from "../lib/orders/orders";
import { DEFAULT_DISCOUNT_RULE } from "../lib/senior-pwd/discount-rule";
import { createTestDatabase } from "./helpers/test-database";

vi.mock("../lib/orders/stock", async (importOriginal) => ({ ...await importOriginal<typeof import("../lib/orders/stock")>(), gatewayShopStock: () => new FakeShopStock() }));
vi.mock("../lib/email/brevo-transport", () => ({
  createBrevoTransport: () => ({ transport: { sendMail: vi.fn(async () => {}) }, sender: "shop@example.com" }),
  requiredEnvironment: () => "https://shop.example.com",
}));

describe("codAllowed", () => {
  test("₱1,000.00 and below is allowed; a centavo more is not", () => {
    expect(COD_LIMIT_IN_CENTAVOS).toBe(100000);
    expect(codAllowed(100000)).toBe(true);
    expect(codAllowed(87600)).toBe(true);
    expect(codAllowed(100001)).toBe(false);
    expect(codAllowed(219000)).toBe(false);
  });
});

describe("isInDeliveryArea", () => {
  test.each([
    [{ region: "NCR", province: "" }, true],
    [{ region: null, province: "Metro Manila" }, true],
    [{ province: "Metro Manila" }, true],
    [{ region: "CALABARZON", province: "Rizal" }, true],
    [{ region: "CALABARZON", province: "Cavite" }, false],
    [{ region: "Central Visayas", province: "Cebu" }, false],
    [{ region: null, province: "Bulacan" }, false],
  ])("%o → %s", (address, expected) => {
    expect(isInDeliveryArea(address)).toBe(expected);
  });

  test("the PSGC picker offers only NCR, and Rizal in CALABARZON", () => {
    const regions = [{ code: "130000000", name: "NCR" }, { code: "040000000", name: "CALABARZON" }, { code: "070000000", name: "Central Visayas" }];
    expect(deliveryAreaOptions({ level: "region" }, regions).map((r) => r.name)).toEqual(["NCR", "CALABARZON"]);
    const provinces = [{ code: "041000000", name: "Batangas" }, { code: "045800000", name: "Rizal" }];
    expect(deliveryAreaOptions({ level: "province", region: "040000000" }, provinces).map((p) => p.name)).toEqual(["Rizal"]);
    const cities = [{ code: "1", name: "Antipolo" }];
    expect(deliveryAreaOptions({ level: "city", region: "040000000", province: "045800000" } as never, cities)).toEqual(cities);
  });
});

describe("placing an Order", () => {
  let client: PGlite;

  beforeEach(async () => {
    client = await createTestDatabase();
    const db = drizzle(client);
    await db.insert(customers).values({ id: "c1", firstName: "Jane", lastName: "Doe", fullName: "Jane Doe", email: "jane@example.com", contactNumber: "09171234567", marketingOptIn: false });
    await db.insert(products).values({ slug: "ube-halaya", name: "Ube Halaya Smooth", description: "Ube halaya." });
    await db.insert(sizes).values({ productSlug: "ube-halaya", label: "Jar", priceInCentavos: 21900, available: true });
  });
  afterEach(async () => { await client.close(); });

  async function place(quantity: number, input: Partial<PlaceOrderInput>, province = "Metro Manila") {
    const db = drizzle(client);
    await client.query("insert into addresses (customer_id, label, street, barangay, city, province, postal_code, country, is_default) values ('c1', 'Home', '1 Main St', 'San Jose', 'Somewhere', $1, '1600', 'Philippines', true)", [province]);
    const sizeId = (await client.query<{ id: number }>("select id from sizes")).rows[0].id;
    await createCartStore(db).addSize("c1", sizeId, quantity);
    const addressId = (await client.query<{ id: number }>("select id from addresses")).rows[0].id;
    const store = createOrderStore(db, undefined, undefined, () => {}, async () => null, async () => 6, async () => DEFAULT_DISCOUNT_RULE);
    return store.place("c1", { fulfillmentMethod: "delivery", paymentMethod: "cash-on-delivery", addressId, ...input });
  }

  test("Cash on Delivery over ₱1,000 is refused: nothing is placed and the Cart is kept", async () => {
    await expect(place(10, {})).rejects.toThrow(COD_OVER_LIMIT_MESSAGE);
    const db = drizzle(client);
    expect(await db.select().from(orders)).toHaveLength(0);
    expect(await db.select().from(cartLines)).toHaveLength(1);
  });

  test("Cash on Delivery at ₱1,000 or less is placed", async () => {
    await expect(place(4, {})).resolves.toMatchObject({ paymentMethod: "cash-on-delivery", subtotalInCentavos: 87600 });
  });

  test("GCash over ₱1,000 is placed", async () => {
    await expect(place(10, { paymentMethod: "gcash" })).resolves.toMatchObject({ paymentMethod: "gcash", subtotalInCentavos: 219000 });
  });

  test("Rizal is delivered to", async () => {
    await expect(place(1, {}, "Rizal")).resolves.toMatchObject({ subtotalInCentavos: 21900 });
  });

  test("an Address outside NCR and Rizal is refused", async () => {
    await expect(place(1, {}, "Cavite")).rejects.toThrow(OUTSIDE_DELIVERY_AREA_MESSAGE);
    expect(await drizzle(client).select().from(orders)).toHaveLength(0);
  });
});
