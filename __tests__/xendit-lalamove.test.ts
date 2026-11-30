import { createHmac } from "node:crypto";

import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, describe, expect, test, vi } from "vitest";

import { createLalamoveClient, lalamoveConfig, lalamoveSignature, pesosToCentavos, toE164, type LalamoveClient } from "../lib/couriers/lalamove";
import { customers, orderDeliveryAddresses, orderLalamoveBookings, orderLines, orders, orderXenditInvoices } from "../lib/db/schema";
import { deliveryPin, quoteDelivery } from "../lib/orders/delivery-quote";
import { applyLalamoveEvent, bookLalamove } from "../lib/orders/lalamove-booking";
import { applyXenditInvoice, startOnlinePayment } from "../lib/orders/online-payment";
import { createXenditClient, isTestMode, orderIdFromExternalId, verifyCallbackToken, xenditConfig, type XenditClient, type XenditInvoice } from "../lib/payments/xendit";
import { createTestDatabase } from "./helpers/test-database";

const clients: Awaited<ReturnType<typeof createTestDatabase>>[] = [];
afterEach(async () => { for (const client of clients.splice(0)) await client.close(); });

async function fixture(order: Partial<typeof orders.$inferInsert> = {}) {
  const client = await createTestDatabase(); clients.push(client);
  const db = drizzle(client);
  await db.insert(customers).values({ id: "c1", firstName: "Maria", lastName: "Santos", fullName: "Maria Santos", email: "maria@example.com", contactNumber: "09171234567", marketingOptIn: false });
  const [row] = await db.insert(orders).values({
    customerId: "c1", status: "confirmed", fulfillmentMethod: "delivery", paymentMethod: "gcash", subtotalInCentavos: 50000,
    deliveryFeeInCentavos: 9300, totalInCentavos: 59300, confirmedAt: new Date(), paymentDeadlineAt: new Date(Date.now() + 86_400_000), ...order,
  }).returning();
  await db.insert(orderLines).values({ orderId: row.id, productName: "Ube Jam", sizeLabel: "250 g", priceInCentavos: 25000, quantity: 2 });
  return { db, order: row };
}

const invoice = (patch: Partial<XenditInvoice> = {}): XenditInvoice => ({
  id: "inv_1", externalId: "order-1", status: "PAID", amountInCentavos: 59300, invoiceUrl: "https://checkout-staging.xendit.co/web/inv_1",
  expiresAt: new Date(Date.now() + 3_600_000), paidAt: new Date("2026-11-30T05:00:00Z"), paidAmountInCentavos: 59300, paymentChannel: "GCASH", ...patch,
});

describe("Lalamove client", () => {
  test("signs <time>\\r\\n<METHOD>\\r\\n<path>\\r\\n\\r\\n<body> with HMAC-SHA256", () => {
    const expected = createHmac("sha256", "sk_test_x").update("1700000000000\r\nPOST\r\n/v3/quotations\r\n\r\n{}").digest("hex");
    expect(lalamoveSignature("sk_test_x", "1700000000000", "POST", "/v3/quotations", "{}")).toBe(expected);
  });

  test("sends the signed Authorization and PH market headers, and reads the quote in centavos", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ data: {
      quotationId: "q1", expiresAt: "2026-11-30T05:08:52.00Z", priceBreakdown: { total: "93.50", currency: "PHP" }, stops: [{ stopId: "s1" }, { stopId: "s2" }],
    } }), { status: 201 }));
    const client = createLalamoveClient({ apiKey: "pk_test_k", apiSecret: "sk_test_s", baseUrl: "https://rest.sandbox.lalamove.com" }, fetcher, () => 1700000000000);
    const quote = await client.quote({ lat: 14.56, lng: 121.16, address: "Store" }, { lat: 14.57, lng: 121.08, address: "Pasig" });
    expect(quote).toMatchObject({ quotationId: "q1", priceInCentavos: 9350, stopIds: ["s1", "s2"] });
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://rest.sandbox.lalamove.com/v3/quotations");
    const headers = init.headers as Record<string, string>;
    expect(headers.Market).toBe("PH");
    expect(headers.Authorization).toBe(`hmac pk_test_k:1700000000000:${lalamoveSignature("sk_test_s", "1700000000000", "POST", "/v3/quotations", String(init.body))}`);
  });

  test("turns Lalamove's errors into a plain message", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ errors: [{ id: "ERR_OUT_OF_SERVICE_AREA", message: "Out of service area" }] }), { status: 422 }));
    const client = createLalamoveClient({ apiKey: "k", apiSecret: "s", baseUrl: "https://x" }, fetcher);
    await expect(client.quote({ lat: 1, lng: 1, address: "a" }, { lat: 1, lng: 1, address: "b" })).rejects.toThrow("Out of service area");
  });

  test("helpers: pesos to centavos, E.164 phones, config needs both keys", () => {
    expect(pesosToCentavos("93")).toBe(9300);
    expect(pesosToCentavos("93.5")).toBe(9350);
    expect(() => pesosToCentavos("abc")).toThrow();
    expect(toE164("0917 123 4567")).toBe("+639171234567");
    expect(toE164("+639171234567")).toBe("+639171234567");
    expect(lalamoveConfig({ LALAMOVE_API_KEY: "k" })).toBeNull();
    expect(lalamoveConfig({ LALAMOVE_API_KEY: "k", LALAMOVE_API_SECRET: "s" })?.baseUrl).toBe("https://rest.sandbox.lalamove.com");
  });

  test("a pin outside the Philippines is refused, and a failed quote falls back to a hand-quoted fee", async () => {
    expect(deliveryPin.safeParse({ lat: 35, lng: 139 }).success).toBe(false);
    expect(await quoteDelivery({ lat: 14.5, lng: 121 }, "Pasig", 2, null)).toMatchObject({ ok: false, reason: "unavailable" });
    const failing = { quote: vi.fn(async () => { throw new Error("down"); }) } as unknown as LalamoveClient;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await quoteDelivery({ lat: 14.5, lng: 121 }, "Pasig", 2, failing)).toMatchObject({ ok: false, reason: "failed" });
  });
});

describe("Xendit client", () => {
  test("checks the callback token in constant time, and reads test mode from the key", () => {
    const config = xenditConfig({ XENDIT_SECRET_KEY: "xnd_development_abc", XENDIT_WEBHOOK_TOKEN: "token-123" })!;
    expect(verifyCallbackToken(config, "token-123")).toBe(true);
    expect(verifyCallbackToken(config, "token-124")).toBe(false);
    expect(verifyCallbackToken(config, null)).toBe(false);
    expect(isTestMode(config)).toBe(true);
    expect(xenditConfig({ XENDIT_SECRET_KEY: "x" })).toBeNull();
  });

  test("maps external ids back to Orders", () => {
    expect(orderIdFromExternalId("order-42")).toBe(42);
    expect(orderIdFromExternalId("order-42-3")).toBe(42);
    expect(orderIdFromExternalId("connectivity-check")).toBeNull();
  });

  test("asks for the chosen channel, and falls back to every channel when it is not switched on", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetcher = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      bodies.push(body);
      if (body.payment_methods) return new Response(JSON.stringify({ error_code: "UNAVAILABLE_PAYMENT_METHOD_ERROR" }), { status: 400 });
      return new Response(JSON.stringify({ id: "inv_9", external_id: body.external_id, status: "PENDING", amount: body.amount, invoice_url: "https://checkout-staging.xendit.co/web/inv_9", expiry_date: "2026-12-01T00:00:00Z" }), { status: 200 });
    });
    const client = createXenditClient({ secretKey: "xnd_development_k", webhookToken: "t", baseUrl: "https://api.xendit.co" }, fetcher as typeof fetch);
    const created = await client.createInvoice({ orderId: 7, attempt: 1, amountInCentavos: 59350, paymentMethod: "gcash", expiresAt: new Date(Date.now() + 3_600_000), returnUrl: "https://shop/profile/orders", description: "Order #7" });
    expect(created).toMatchObject({ id: "inv_9", amountInCentavos: 59350 });
    expect(bodies[0]).toMatchObject({ external_id: "order-7", amount: 593.5, currency: "PHP", payment_methods: ["GCASH"] });
    expect(bodies[1].payment_methods).toBeUndefined();
  });
});

describe("Paying online", () => {
  const fakeXendit = (id = "inv_1") => ({
    createInvoice: vi.fn(async (input: { orderId: number; amountInCentavos: number }) => invoice({ id, externalId: `order-${input.orderId}`, status: "PENDING", amountInCentavos: input.amountInCentavos, paidAt: null, paidAmountInCentavos: null })),
    getInvoice: vi.fn(),
  }) as unknown as XenditClient & { createInvoice: ReturnType<typeof vi.fn> };

  test("opens one invoice for the confirmed total and reuses it on a second click", async () => {
    const { db, order } = await fixture();
    const xendit = fakeXendit();
    const first = await startOnlinePayment(db, xendit, { customerId: "c1", orderId: order.id, returnUrl: "https://shop/profile/orders" });
    const second = await startOnlinePayment(db, xendit, { customerId: "c1", orderId: order.id, returnUrl: "https://shop/profile/orders" });
    expect(second.invoiceUrl).toBe(first.invoiceUrl);
    expect(xendit.createInvoice).toHaveBeenCalledTimes(1);
    expect(xendit.createInvoice.mock.calls[0][0]).toMatchObject({ amountInCentavos: 59300, paymentMethod: "gcash" });
  });

  test("refuses another Customer's Order, an unconfirmed one, and Cash on Delivery", async () => {
    const { db, order } = await fixture();
    await expect(startOnlinePayment(db, fakeXendit(), { customerId: "c2", orderId: order.id, returnUrl: "x" })).rejects.toThrow("Order was not found.");
    const placed = await fixture({ status: "placed", confirmedAt: null });
    await expect(startOnlinePayment(placed.db, fakeXendit(), { customerId: "c1", orderId: placed.order.id, returnUrl: "x" })).rejects.toThrow("not confirmed");
    const cod = await fixture({ paymentMethod: "cash-on-delivery" });
    await expect(startOnlinePayment(cod.db, fakeXendit(), { customerId: "c1", orderId: cod.order.id, returnUrl: "x" })).rejects.toThrow("cash on delivery");
  });

  test("a PAID invoice marks the Order paid by Xendit exactly once", async () => {
    const { db, order } = await fixture();
    expect(await applyXenditInvoice(db, invoice({ externalId: `order-${order.id}` }))).toEqual({ kind: "paid", orderId: order.id });
    expect(await applyXenditInvoice(db, invoice({ externalId: `order-${order.id}` }))).toEqual({ kind: "replayed", orderId: order.id });
    const [paid] = await db.select().from(orders).where(eq(orders.id, order.id));
    expect(paid).toMatchObject({ status: "paid", paidById: "xendit", paidByName: "Xendit" });
    expect(await db.select().from(orderXenditInvoices)).toEqual([expect.objectContaining({ status: "PAID", paymentChannel: "GCASH", needsManagerReview: false })]);
  });

  test("money for a cancelled Order, or for the wrong amount, waits for a Manager and never reopens the Order", async () => {
    const cancelled = await fixture({ status: "cancelled" });
    expect(await applyXenditInvoice(cancelled.db, invoice({ externalId: `order-${cancelled.order.id}` }))).toMatchObject({ kind: "needs-manager-review" });
    expect((await cancelled.db.select().from(orders))[0].status).toBe("cancelled");
    const short = await fixture();
    expect(await applyXenditInvoice(short.db, invoice({ externalId: `order-${short.order.id}`, paidAmountInCentavos: 100 }))).toMatchObject({ kind: "needs-manager-review" });
    expect((await short.db.select().from(orderXenditInvoices))[0].needsManagerReview).toBe(true);
  });

  test("an EXPIRED invoice is recorded and changes nothing else; foreign invoices are ignored", async () => {
    const { db, order } = await fixture();
    expect(await applyXenditInvoice(db, invoice({ externalId: `order-${order.id}`, status: "EXPIRED", paidAt: null, paidAmountInCentavos: null }))).toMatchObject({ kind: "recorded" });
    expect((await db.select().from(orders))[0].status).toBe("confirmed");
    expect(await applyXenditInvoice(db, invoice({ externalId: "connectivity-check" }))).toMatchObject({ kind: "ignored" });
  });
});

describe("Booking Lalamove", () => {
  const staff = { staffId: "s1", staffName: "Ana Reyes" };
  function fakeLalamove() {
    return {
      quote: vi.fn(async () => ({ quotationId: "q1", priceInCentavos: 10500, expiresAt: new Date(), stopIds: ["a", "b"] as [string, string] })),
      placeOrder: vi.fn(async () => ({ orderId: "LL1", status: "ASSIGNING_DRIVER", shareLink: "https://share.sandbox.lalamove.com/x", priceInCentavos: 10500, driverId: null })),
      getOrder: vi.fn(async () => ({ orderId: "LL1", status: "ON_GOING", shareLink: "https://share.sandbox.lalamove.com/x", priceInCentavos: 10500, driverId: "d1" })),
      getDriver: vi.fn(async () => ({ name: "Juan Dela Cruz", phone: "+639181234567", plate: "ABC 1234" })),
      cancelOrder: vi.fn(), setWebhook: vi.fn(),
    } as unknown as LalamoveClient & Record<"quote" | "placeOrder", ReturnType<typeof vi.fn>>;
  }

  async function packed(patch: Partial<typeof orders.$inferInsert> = {}) {
    const fx = await fixture({ status: "preparing", lalamoveQuoteInCentavos: 9300, ...patch });
    await fx.db.insert(orderDeliveryAddresses).values({ orderId: fx.order.id, label: "Home", street: "1 Rizal St", barangay: "San Roque", city: "Antipolo", province: "Rizal", postalCode: "1870", country: "Philippines", latitude: 14.57, longitude: 121.08 });
    return fx;
  }

  test("books once from the pin, returns the share link and the checkout quote, and a second click gets the same booking", async () => {
    const { db, order } = await packed();
    const lalamove = fakeLalamove();
    const first = await bookLalamove(db, lalamove, order.id, staff);
    expect(first).toMatchObject({ lalamoveOrderId: "LL1", shareLink: "https://share.sandbox.lalamove.com/x", priceInCentavos: 10500, checkoutQuoteInCentavos: 9300, replayed: false });
    expect(lalamove.placeOrder.mock.calls[0][0]).toMatchObject({ recipient: { name: "Maria Santos", phone: "09171234567" } });
    expect((await bookLalamove(db, lalamove, order.id, staff)).replayed).toBe(true);
    expect(lalamove.placeOrder).toHaveBeenCalledTimes(1);
    expect(await db.select().from(orderLalamoveBookings)).toEqual([expect.objectContaining({ bookedByName: "Ana Reyes" })]);
  });

  test("refuses before packing and without a pin", async () => {
    const early = await packed({ status: "paid" });
    await expect(bookLalamove(early.db, fakeLalamove(), early.order.id, staff)).rejects.toThrow("Pack the Order");
    const noPin = await fixture({ status: "preparing" });
    await expect(bookLalamove(noPin.db, fakeLalamove(), noPin.order.id, staff)).rejects.toThrow("no delivery pin");
  });

  test("the webhook fills the rider on a dispatched Lalamove Order from what Lalamove reports", async () => {
    const { db, order } = await packed();
    const lalamove = fakeLalamove();
    await bookLalamove(db, lalamove, order.id, staff);
    await db.update(orders).set({ status: "dispatched", courier: "Lalamove", courierTrackingUrl: null }).where(eq(orders.id, order.id));
    expect(await applyLalamoveEvent(db, lalamove, "LL1")).toEqual({ kind: "updated", orderId: order.id, riderChanged: true });
    const [row] = await db.select().from(orders).where(eq(orders.id, order.id));
    expect(row).toMatchObject({ riderName: "Juan Dela Cruz", riderPlate: "ABC 1234", riderPhone: "09181234567", courierTrackingUrl: "https://share.sandbox.lalamove.com/x" });
    expect(await applyLalamoveEvent(db, lalamove, "unknown")).toMatchObject({ kind: "ignored" });
  });
});
