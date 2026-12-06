import { FakeShopStock } from "./helpers/fake-shop-stock";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { addresses, customers, products, sizes } from "../lib/db/schema";
import { createCartStore } from "../lib/orders/cart";
import { createOrderStore } from "../lib/orders/orders";
import { createTestDatabase } from "./helpers/test-database";

const { getDatabase, requireCustomer, sendOrderPlacedEmail, after } = vi.hoisted(() => ({
  getDatabase: vi.fn(),
  requireCustomer: vi.fn(),
  sendOrderPlacedEmail: vi.fn(),
  after: vi.fn<(callback: () => Promise<void>) => void>(),
}));
// Cash on Delivery is switched off in the shop (2026-12-06); these tests cover its kept code, switched on.
vi.mock("@/lib/orders/cod", async (original) => ({ ...(await original<typeof import("@/lib/orders/cod")>()), COD_ENABLED: true }));
vi.mock("@/lib/db", () => ({ getDatabase }));
vi.mock("@/lib/customer/current-visitor", () => ({ requireCustomer }));
vi.mock("@/lib/email/order-placed-email", () => ({ sendOrderPlacedEmail }));
vi.mock("next/server", () => ({ after }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
// Which methods the shop has on is not under test here.
vi.mock("@/lib/orders/payment-availability", () => ({ fetchPaymentAvailability: async () => ({ "cash-on-delivery": true, gcash: true, maya: true, "bank-transfer": true }) }));

import { placeOrder } from "../app/(site)/(protected)/checkout/actions";

let client: PGlite;
let addressId: number;
const fetcher = vi.fn<typeof fetch>();

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubEnv("API_GATEWAY_URL", "https://gateway.example/");
  vi.stubEnv("API_GATEWAY_CALLER_KEY", "storefront-key");
  vi.stubGlobal("fetch", fetcher);
  fetcher.mockReset().mockResolvedValue(new Response(null, { status: 202 }));
  requireCustomer.mockResolvedValue({ userId: "customer-1", email: "jane@example.com" });
  sendOrderPlacedEmail.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
  client = await createTestDatabase();
  const database = drizzle(client);
  getDatabase.mockReturnValue(database);
  await database.insert(customers).values({
    id: "customer-1", firstName: "Jane", lastName: "Doe", fullName: "Jane Doe",
    email: "jane@example.com", contactNumber: "09171234567", marketingOptIn: false,
  });
  const [address] = await database.insert(addresses).values({
    customerId: "customer-1", label: "Home", street: "1 Main St", barangay: "One",
    city: "Manila", province: "Metro Manila", postalCode: "1000", country: "Philippines", isDefault: true,
  }).returning();
  addressId = address.id;
  await database.insert(products).values({ slug: "jam", name: "Jam", description: "Ube" });
  const [size] = await database.insert(sizes).values({
    productSlug: "jam", label: "250g", priceInCentavos: 21900, available: true,
  }).returning();
  await createCartStore(database).addSize("customer-1", size.id, 1);
});

afterEach(async () => {
  await client.close();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test.each([
  ["delivery", "cash-on-delivery"], ["delivery", "gcash"],
] as const)("%s / %s sends one kind-only signal after checkout responds", async (fulfillmentMethod, paymentMethod) => {
  const response = await placeOrder({ fulfillmentMethod, paymentMethod, addressId });
  expect(response).toEqual({ orderId: expect.any(Number) });
  expect(fetcher).not.toHaveBeenCalled();
  expect(after).toHaveBeenCalledTimes(2);
  for (const [callback] of after.mock.calls) await callback();
  expect(fetcher).toHaveBeenCalledTimes(2);
  const [url, init] = fetcher.mock.calls.find(([url]) => String(url).endsWith("/creoms/notifications/signal"))!;
  expect(url).toBe("https://gateway.example/creoms/notifications/signal");
  expect(init).toMatchObject({
    method: "POST", headers: { Authorization: "Bearer storefront-key", "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "Order" }), signal: expect.any(AbortSignal),
  });
  expect(sendOrderPlacedEmail).toHaveBeenCalledTimes(1);
});

test.each(["gateway", "CREOMS", "network", "configuration"])("%s outage leaves checkout, Cart and the persisted Order unchanged", async (outage) => {
  if (outage === "configuration") vi.stubEnv("API_GATEWAY_CALLER_KEY", "");
  else if (outage === "network") fetcher.mockRejectedValue(new TypeError("fetch failed"));
  else fetcher.mockResolvedValue(new Response(null, { status: outage === "gateway" ? 502 : 503 }));
  const response = await placeOrder({ fulfillmentMethod: "delivery", paymentMethod: "cash-on-delivery", addressId });
  expect(response).toEqual({ orderId: expect.any(Number) });
  expect(after).toHaveBeenCalledTimes(2);
  for (const [callback] of after.mock.calls) await expect(callback()).resolves.toBeUndefined();
  const database = drizzle(client);
  await expect(createOrderStore(database).listForCustomer("customer-1")).resolves.toMatchObject([
    { id: response.orderId, status: "placed", subtotalInCentavos: 21900 },
  ]);
  await expect(createCartStore(database).get("customer-1")).resolves.toMatchObject({ lines: [] });
  expect(sendOrderPlacedEmail).toHaveBeenCalledTimes(1);
});

test("a failed Order sends no signal", async () => {
  await createCartStore(drizzle(client)).clear("customer-1");
  await expect(placeOrder({ fulfillmentMethod: "delivery", paymentMethod: "gcash", addressId })).rejects.toThrow("empty");
  expect(after).not.toHaveBeenCalled();
  expect(fetcher).not.toHaveBeenCalled();
});

test("a failed confirmation email still schedules the Staff signal", async () => {
  sendOrderPlacedEmail.mockRejectedValue(new Error("email unavailable"));
  await expect(placeOrder({ fulfillmentMethod: "delivery", paymentMethod: "gcash", addressId })).resolves.toEqual({ orderId: expect.any(Number) });
  expect(after).toHaveBeenCalledTimes(2);
  for (const [callback] of after.mock.calls) await callback();
  expect(fetcher).toHaveBeenCalledTimes(2);
});

test("a committed checkout publishes a payload-free Staff Orders invalidation", async () => {
  await placeOrder({ fulfillmentMethod: "delivery", paymentMethod: "cash-on-delivery", addressId });
  for (const [callback] of after.mock.calls) await callback();
  expect(fetcher).toHaveBeenCalledWith("https://gateway.example/notifications/orders/changed", expect.objectContaining({
    method: "POST", body: "{}",
    headers: { Authorization: "Bearer storefront-key", "Content-Type": "application/json" },
  }));
});

vi.mock("../lib/orders/stock", async importOriginal => ({ ...await importOriginal<typeof import("../lib/orders/stock")>(), gatewayShopStock: () => new FakeShopStock() }));
