import { createHmac } from "node:crypto";

import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, describe, expect, test, vi } from "vitest";

import { courierBooking } from "../lib/validators/courier";
import { SANDBOX_RIDERS, isLalamoveSandbox, sandboxRider } from "../lib/couriers/sandbox-riders";
import { createLalamoveClient, lalamoveConfig, lalamoveSignature, pesosToCentavos, toE164, type LalamoveClient } from "../lib/couriers/lalamove";
import { customerNotifications, customers, failedDeliveries, orderCancellations, orderCancelRequests, orderDeliveryAddresses, orderLalamoveBookings, orderLines, orders, orderXenditInvoices, stockOutbox } from "../lib/db/schema";
import { deliveryPin, quoteDelivery } from "../lib/orders/delivery-quote";
import { applyLalamoveEvent, bookLalamove, estimateArrival, lalamoveDetails } from "../lib/orders/lalamove-booking";
import { recordCodCollection } from "../lib/orders/cod-collection";
import { createOrderStore } from "../lib/orders/orders";
import { applyXenditInvoice, startOnlinePayment } from "../lib/orders/online-payment";
import { createXenditClient, isTestMode, orderIdFromExternalId, verifyCallbackToken, xenditConfig, type XenditClient, type XenditInvoice } from "../lib/payments/xendit";
import { createTestDatabase } from "./helpers/test-database";
import { LALAMOVE_FAILED_MESSAGE } from "../lib/orders/lalamove-failure";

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

  test("sandbox keys swap Lalamove's one test driver for a stand-in rider, the same one on every read of a booking", async () => {
    const fetcher = vi.fn(async () => Response.json({ data: { name: "TestDriver 34567", phone: "+6311015084", plateNumber: "VP9946964", photo: "https://x/p.png" } }));
    const sandbox = createLalamoveClient({ apiKey: "k", apiSecret: "s", baseUrl: "https://rest.sandbox.lalamove.com" }, fetcher as typeof fetch);
    const first = await sandbox.getDriver("3645206200691974231", "80557");
    expect(SANDBOX_RIDERS).toContainEqual({ name: first.name, phone: first.phone, plate: first.plate });
    expect(first.photo).toBe("https://x/p.png");
    expect(await sandbox.getDriver("3645206200691974231", "80557")).toEqual(first);
    const picked = new Set(Array.from({ length: 50 }, (_, index) => sandboxRider(`36452062006919${index}`).name));
    expect(picked.size).toBe(5);

    const live = createLalamoveClient({ apiKey: "k", apiSecret: "s", baseUrl: "https://rest.lalamove.com" }, fetcher as typeof fetch);
    expect(await live.getDriver("1", "2")).toMatchObject({ name: "TestDriver 34567", plate: "VP9946964" });
    expect([isLalamoveSandbox("https://rest.sandbox.lalamove.com"), isLalamoveSandbox("https://rest.lalamove.com"), isLalamoveSandbox("nope")]).toEqual([true, false, false]);
  });

  test("every stand-in rider passes the rules for a rider Staff type in", () => {
    for (const rider of SANDBOX_RIDERS) {
      expect(courierBooking.safeParse({ name: "Lalamove", riderName: rider.name, riderPlate: rider.plate, riderPhone: rider.phone.replace(/^\+63/, "0") }).success).toBe(true);
    }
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

  test("a QR Ph Order's invoice offers Xendit's QR Ph code only", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetcher = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      bodies.push(body);
      return new Response(JSON.stringify({ id: "inv_10", external_id: body.external_id, status: "PENDING", amount: body.amount, invoice_url: "https://checkout-staging.xendit.co/web/inv_10", expiry_date: "2026-12-01T00:00:00Z" }), { status: 200 });
    });
    const client = createXenditClient({ secretKey: "xnd_development_k", webhookToken: "t", baseUrl: "https://api.xendit.co" }, fetcher as typeof fetch);
    await client.createInvoice({ orderId: 8, attempt: 1, amountInCentavos: 120000, paymentMethod: "qrph", expiresAt: new Date(Date.now() + 3_600_000), returnUrl: "https://shop/profile/orders", description: "Order #8" });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ external_id: "order-8", amount: 1200, payment_methods: ["QRPH"] });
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

  test("two tabs clicking Pay now at the same moment open one invoice", async () => {
    const { db, order } = await fixture();
    const xendit = fakeXendit();
    const input = { customerId: "c1", orderId: order.id, returnUrl: "https://shop/profile/orders" };
    const [a, b] = await Promise.all([startOnlinePayment(db, xendit, input), startOnlinePayment(db, xendit, input)]);
    expect(a.invoiceUrl).toBe(b.invoiceUrl);
    expect(xendit.createInvoice).toHaveBeenCalledTimes(1);
  });

  test("a tab still showing Pay now after paying in another is refused as stale, with no new invoice", async () => {
    const { db, order } = await fixture();
    const xendit = fakeXendit();
    await applyXenditInvoice(db, invoice({ externalId: `order-${order.id}` }));
    const refused = startOnlinePayment(db, xendit, { customerId: "c1", orderId: order.id, returnUrl: "x" });
    await expect(refused).rejects.toMatchObject({ stale: true, message: expect.stringMatching(/already paid/) });
    expect(xendit.createInvoice).not.toHaveBeenCalled();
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

  test("Staff's note to the rider follows the Order number in the drop-off remarks", async () => {
    const { db, order } = await packed();
    const lalamove = fakeLalamove();
    await bookLalamove(db, lalamove, order.id, staff, "Call on arrival, gate code 1234");
    expect(lalamove.placeOrder.mock.calls[0][0].recipient.remarks).toBe(`Order #${order.id}\nCall on arrival, gate code 1234`);
    const plain = await packed();
    const other = fakeLalamove();
    await bookLalamove(plain.db, other, plain.order.id, staff);
    expect(other.placeOrder.mock.calls[0][0].recipient.remarks).toBe(`Order #${plain.order.id}`);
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
    expect(await applyLalamoveEvent(db, lalamove, "LL1")).toEqual({ kind: "updated", orderId: order.id, riderChanged: true, delivered: false, released: false, notices: [{ kind: "rider-assigned", occurrence: "LL1.d1" }] });
    // The same rider again emails nothing new.
    expect(await applyLalamoveEvent(db, lalamove, "LL1")).toMatchObject({ notices: [] });
    const [row] = await db.select().from(orders).where(eq(orders.id, order.id));
    expect(row).toMatchObject({ riderName: "Juan Dela Cruz", riderPlate: "ABC 1234", riderPhone: "09181234567", courierTrackingUrl: "https://share.sandbox.lalamove.com/x" });
    expect(await applyLalamoveEvent(db, lalamove, "unknown")).toMatchObject({ kind: "ignored" });
  });

  const completedAt = new Date("2026-11-30T06:00:00Z");
  function completedLalamove() {
    const lalamove = fakeLalamove();
    (lalamove.getOrder as unknown as ReturnType<typeof vi.fn>).mockImplementation(async () => ({
      orderId: "LL1", status: "COMPLETED", shareLink: "https://share.sandbox.lalamove.com/x", priceInCentavos: 10500, driverId: "d1",
      price: { base: 9000, extraMileage: 1500, surcharge: null, total: 10500 }, distanceMeters: 5200,
      stops: [
        { lat: 14.6, lng: 121.1, address: "Store", pod: null },
        { lat: 14.57, lng: 121.08, address: "1 Rizal St", pod: { status: "DELIVERED", image: "https://pod.lalamove.com/1.jpg", deliveredAt: completedAt } },
      ],
    }));
    return lalamove;
  }
  async function dispatchedWithLalamove(patch: Partial<typeof orders.$inferInsert> = {}) {
    const fx = await packed(patch);
    await bookLalamove(fx.db, fakeLalamove(), fx.order.id, staff);
    await fx.db.update(orders).set({ status: "dispatched", courier: "Lalamove", courierTrackingUrl: "https://share.sandbox.lalamove.com/x" }).where(eq(orders.id, fx.order.id));
    return fx;
  }

  test("a COMPLETED booking marks the dispatched Order delivered by Lalamove, once, with the proof photo", async () => {
    const { db, order } = await dispatchedWithLalamove();
    const lalamove = completedLalamove();
    expect(await applyLalamoveEvent(db, lalamove, "LL1")).toMatchObject({ delivered: true });
    expect(await applyLalamoveEvent(db, lalamove, "LL1")).toMatchObject({ delivered: false });
    const [row] = await db.select().from(orders).where(eq(orders.id, order.id));
    expect(row).toMatchObject({ status: "delivered", deliveredAt: completedAt, deliveryPhotoFileId: null, codCollectedAt: null });
    const [booking] = await db.select().from(orderLalamoveBookings);
    expect(booking).toMatchObject({ status: "COMPLETED", podImageUrl: "https://pod.lalamove.com/1.jpg", completedAt });
    expect(await db.select().from(customerNotifications)).toHaveLength(1);
  });

  test("Staff marked it delivered first: a later COMPLETED only records Lalamove's proof on the booking", async () => {
    const { db, order } = await dispatchedWithLalamove();
    const manualAt = new Date();
    expect(await createOrderStore(db).advance(order.id, { status: "delivered", deliveryProofUrl: "https://share.sandbox.lalamove.com/x" })).toMatchObject({ status: "delivered" });
    expect(await applyLalamoveEvent(db, completedLalamove(), "LL1")).toMatchObject({ delivered: false });
    const [row] = await db.select().from(orders).where(eq(orders.id, order.id));
    expect(row).toMatchObject({ status: "delivered", deliveryProofUrl: "https://share.sandbox.lalamove.com/x" });
    expect(row.deliveredAt!.getTime()).toBeGreaterThanOrEqual(manualAt.getTime() - 1000);
    const [booking] = await db.select().from(orderLalamoveBookings);
    expect(booking).toMatchObject({ status: "COMPLETED", podImageUrl: "https://pod.lalamove.com/1.jpg" });
  });

  test("Cash on Delivery: Lalamove delivers, the cash stays for Staff, who record it once and only for the total", async () => {
    const { db, order } = await dispatchedWithLalamove({ paymentMethod: "cash-on-delivery" });
    await applyLalamoveEvent(db, completedLalamove(), "LL1");
    const [row] = await db.select().from(orders).where(eq(orders.id, order.id));
    expect(row).toMatchObject({ status: "delivered", codCollectedAt: null });
    await expect(recordCodCollection(db, order.id, { amountInCentavos: 1, ...staff })).rejects.toThrow("must equal the Order total");
    expect(await recordCodCollection(db, order.id, { amountInCentavos: 59300, ...staff })).toEqual({ replayed: false });
    expect(await recordCodCollection(db, order.id, { amountInCentavos: 59300, ...staff })).toEqual({ replayed: true });
    const [after] = await db.select().from(orders).where(eq(orders.id, order.id));
    expect(after).toMatchObject({ codCollectedAmountInCentavos: 59300, codCollectedByName: "Ana Reyes" });
  });

  test("an open failed delivery, or an Order not dispatched, is left for Staff", async () => {
    const failed = await dispatchedWithLalamove();
    await failed.db.insert(failedDeliveries).values({ id: "f1", orderId: failed.order.id, reason: "No one home", nextStep: "rebook", customerMessage: "We will try again.", staffId: "s1", staffName: "Ana" });
    expect(await applyLalamoveEvent(failed.db, completedLalamove(), "LL1")).toMatchObject({ delivered: false });
    const early = await packed();
    await bookLalamove(early.db, fakeLalamove(), early.order.id, staff);
    expect(await applyLalamoveEvent(early.db, completedLalamove(), "LL1")).toMatchObject({ delivered: false });
    const [row] = await early.db.select().from(orders).where(eq(orders.id, early.order.id));
    expect(row.status).toBe("preparing");
  });

  function endedLalamove(status: string) {
    const lalamove = fakeLalamove();
    (lalamove.getOrder as unknown as ReturnType<typeof vi.fn>).mockImplementation(async () => ({
      orderId: "LL1", status, shareLink: "https://share.sandbox.lalamove.com/x", priceInCentavos: 10500, driverId: null,
    }));
    return lalamove;
  }
  const noRiderAudits = async (db: Awaited<ReturnType<typeof fixture>>["db"]) =>
    (await db.select().from(stockOutbox)).filter((row) => row.key.endsWith(":no-rider") && (row.payload as { action?: string }).action === "delivery.status_changed");

  test("EXPIRED with no rider moves a dispatched Lalamove Order back to preparing", async () => {
    const { db, order } = await dispatchedWithLalamove();
    await db.update(orders).set({ riderName: "Juan", riderPlate: "ABC 1234", riderPhone: "09181234567" }).where(eq(orders.id, order.id));
    expect(await applyLalamoveEvent(db, endedLalamove("EXPIRED"), "LL1")).toEqual({ kind: "updated", orderId: order.id, riderChanged: false, delivered: false, released: true, notices: [] });
    const [row] = await db.select().from(orders).where(eq(orders.id, order.id));
    expect(row).toMatchObject({ status: "preparing", courier: null, courierTrackingUrl: null, riderName: null, riderPlate: null, riderPhone: null });
    const [booking] = await db.select().from(orderLalamoveBookings);
    expect(booking.status).toBe("EXPIRED");
    expect(booking.noRiderAt).toBeInstanceOf(Date);
    expect(await noRiderAudits(db)).toHaveLength(1);
    expect(await db.select().from(customerNotifications)).toHaveLength(0);
  });

  test.each(["REJECTED", "CANCELED"])("%s before pickup also moves the Order back to preparing, and emails the Customer nothing (epic-crms#920)", async (status) => {
    const { db, order } = await dispatchedWithLalamove();
    expect(await applyLalamoveEvent(db, endedLalamove(status), "LL1")).toMatchObject({ released: true, notices: [] });
    const [row] = await db.select().from(orders).where(eq(orders.id, order.id));
    expect(row.status).toBe("preparing");
  });

  test("CANCELED after PICKED_UP leaves the Order dispatched", async () => {
    const { db, order } = await dispatchedWithLalamove();
    await db.update(orderLalamoveBookings).set({ status: "PICKED_UP" });
    expect(await applyLalamoveEvent(db, endedLalamove("CANCELED"), "LL1")).toMatchObject({ released: false });
    const [row] = await db.select().from(orders).where(eq(orders.id, order.id));
    expect(row.status).toBe("dispatched");
    expect((await db.select().from(orderLalamoveBookings))[0].noRiderAt).toBeNull();
  });

  test("a replayed EXPIRED moves the Order once", async () => {
    const { db } = await dispatchedWithLalamove();
    const lalamove = endedLalamove("EXPIRED");
    expect(await applyLalamoveEvent(db, lalamove, "LL1")).toMatchObject({ released: true });
    expect(await applyLalamoveEvent(db, lalamove, "LL1")).toMatchObject({ released: false });
    expect(await noRiderAudits(db)).toHaveLength(1);
  });

  test("an EXPIRED on an older booking does not move the Order", async () => {
    const { db, order } = await dispatchedWithLalamove();
    await db.insert(orderLalamoveBookings).values({ id: "LL2", orderId: order.id, status: "ON_GOING", priceInCentavos: 10500, bookedById: "s1", bookedByName: "Ana", createdAt: new Date(Date.now() + 60_000) });
    expect(await applyLalamoveEvent(db, endedLalamove("EXPIRED"), "LL1")).toMatchObject({ released: false });
    const [row] = await db.select().from(orders).where(eq(orders.id, order.id));
    expect(row.status).toBe("dispatched");
  });

  test("an open failed delivery or a waiting cancel request blocks the move", async () => {
    const failed = await dispatchedWithLalamove();
    await failed.db.insert(failedDeliveries).values({ id: "f1", orderId: failed.order.id, reason: "Customer not home", nextStep: "rebook", customerMessage: "We will try again.", staffId: "s1", staffName: "Ana" });
    expect(await applyLalamoveEvent(failed.db, endedLalamove("EXPIRED"), "LL1")).toMatchObject({ released: false });
    const waiting = await dispatchedWithLalamove();
    await waiting.db.insert(orderCancelRequests).values({ id: "00000000-0000-4000-8000-000000000001", orderId: waiting.order.id, reason: "Changed my mind", requestedById: "c1", requestedByName: "Maria Santos" } as never);
    expect(await applyLalamoveEvent(waiting.db, endedLalamove("EXPIRED"), "LL1")).toMatchObject({ released: false });
  });

  function failedDropOff(status = "PICKED_UP") {
    const lalamove = fakeLalamove();
    (lalamove.getOrder as unknown as ReturnType<typeof vi.fn>).mockImplementation(async () => ({
      orderId: "LL1", status, shareLink: "https://share.sandbox.lalamove.com/x", priceInCentavos: 10500, driverId: "d1",
      stops: [
        { lat: 14.6, lng: 121.1, address: "Store", pod: null },
        { lat: 14.57, lng: 121.08, address: "1 Rizal St", pod: { status: "FAILED", image: null, deliveredAt: null, failedAt: new Date("2026-12-06T12:03:00Z") } },
      ],
    }));
    return lalamove;
  }

  test("unable to deliver: a FAILED drop-off records one failed delivery from Lalamove and opens no cancellation; the Order stays dispatched", async () => {
    const { db, order } = await dispatchedWithLalamove();
    await db.update(orderLalamoveBookings).set({ status: "PICKED_UP" });
    const lalamove = failedDropOff();
    expect(await applyLalamoveEvent(db, lalamove, "LL1")).toMatchObject({ failed: true, delivered: false, released: false, notices: [{ kind: "delivery-failed", occurrence: "LL1" }] });
    expect(await applyLalamoveEvent(db, lalamove, "LL1")).toMatchObject({ failed: false });
    const attempts = await db.select().from(failedDeliveries);
    expect(attempts).toEqual([expect.objectContaining({
      orderId: order.id, reason: "Recipient unreachable", nextStep: "request-cancellation", source: "lalamove", lalamoveBookingId: "LL1",
      staffName: "Lalamove", createdAt: new Date("2026-12-06T12:03:00Z"), rebookedAt: null,
    })]);
    // An unreachable Customer keeps the payment (owner's decision, 2026-12-07): no cancellation, even after the replay.
    expect(await db.select().from(orderCancellations)).toHaveLength(0);
    const [row] = await db.select().from(orders).where(eq(orders.id, order.id));
    expect(row.status).toBe("dispatched");
    expect(await db.select().from(customerNotifications)).toEqual([expect.objectContaining({ type: "order.delivery-failed", body: LALAMOVE_FAILED_MESSAGE })]);
    expect((await db.select().from(stockOutbox)).filter((r) => r.key.endsWith(":unable-to-deliver"))).toHaveLength(1);
    // A COMPLETED read later (the rider brought the goods back) never marks it delivered while the failure is open.
    expect(await applyLalamoveEvent(db, completedLalamove(), "LL1")).toMatchObject({ delivered: false });
  });

  test("the pickup emails the Customer once, with the rider", async () => {
    const { db } = await dispatchedWithLalamove();
    const lalamove = fakeLalamove();
    (lalamove.getOrder as unknown as ReturnType<typeof vi.fn>).mockImplementation(async () => ({ orderId: "LL1", status: "PICKED_UP", shareLink: "https://share.sandbox.lalamove.com/x", priceInCentavos: 10500, driverId: "d1" }));
    expect(await applyLalamoveEvent(db, lalamove, "LL1")).toMatchObject({ notices: [{ kind: "picked-up", occurrence: "LL1" }] });
    expect(await applyLalamoveEvent(db, lalamove, "LL1")).toMatchObject({ notices: [] });
  });

  test("the first pickup saves the pickup time and the estimated arrival from the road route, once (epic-crms#920)", async () => {
    const { db } = await dispatchedWithLalamove();
    const lalamove = fakeLalamove();
    (lalamove.getOrder as unknown as ReturnType<typeof vi.fn>).mockImplementation(async () => ({
      orderId: "LL1", status: "PICKED_UP", shareLink: "https://share.sandbox.lalamove.com/x", priceInCentavos: 10500, driverId: "d1",
      distanceMeters: 5200, stops: [{ lat: 14.6, lng: 121.1, address: "Store", pod: null }, { lat: 14.57, lng: 121.08, address: "1 Rizal St", pod: null }],
    }));
    const route = vi.fn(async () => ({ line: [], distanceMeters: 5200, durationSeconds: 1200, approximate: false }));
    await applyLalamoveEvent(db, lalamove, "LL1", { route });
    const [first] = await db.select().from(orderLalamoveBookings);
    expect(first.estimatedArrivalAt!.getTime() - first.pickedUpAt!.getTime()).toBe(1_200_000);
    await applyLalamoveEvent(db, lalamove, "LL1", { route });
    const [again] = await db.select().from(orderLalamoveBookings);
    expect(again.pickedUpAt).toEqual(first.pickedUpAt);
    expect(route).toHaveBeenCalledTimes(1);
  });

  test("without a road route the estimated arrival uses Lalamove's distance", async () => {
    expect((await estimateArrival({ distanceMeters: 10_000 }, new Date(0), async () => null))?.getTime()).toBe(1_800_000);
    expect(await estimateArrival({}, new Date(0), async () => null)).toBeNull();
  });

  test("a booking saves the vehicle it was quoted for", async () => {
    const { db, order } = await packed();
    await bookLalamove(db, fakeLalamove(), order.id, staff);
    expect((await db.select().from(orderLalamoveBookings))[0].serviceType).toBe("MOTORCYCLE");
  });

  test("unable to deliver: CANCELED after PICKED_UP is a failed delivery too", async () => {
    const { db } = await dispatchedWithLalamove();
    await db.update(orderLalamoveBookings).set({ status: "PICKED_UP" });
    expect(await applyLalamoveEvent(db, endedLalamove("CANCELED"), "LL1")).toMatchObject({ failed: true, released: false });
    expect(await db.select().from(failedDeliveries)).toHaveLength(1);
  });

  test("unable to deliver: nothing is recorded on an older booking, or over a failed delivery Staff already recorded", async () => {
    const older = await dispatchedWithLalamove();
    await older.db.insert(orderLalamoveBookings).values({ id: "LL2", orderId: older.order.id, status: "ON_GOING", priceInCentavos: 10500, bookedById: "s1", bookedByName: "Ana", createdAt: new Date(Date.now() + 60_000) });
    expect(await applyLalamoveEvent(older.db, failedDropOff(), "LL1")).toMatchObject({ failed: false });
    const staffFirst = await dispatchedWithLalamove();
    await staffFirst.db.insert(failedDeliveries).values({ id: "f1", orderId: staffFirst.order.id, reason: "Customer not home", nextStep: "rebook", customerMessage: "We will try again.", staffId: "s1", staffName: "Ana" });
    expect(await applyLalamoveEvent(staffFirst.db, failedDropOff(), "LL1")).toMatchObject({ failed: false });
    expect(await staffFirst.db.select().from(failedDeliveries)).toHaveLength(1);
  });

  test("details: live from Lalamove, the saved booking when Lalamove is down, null when never booked", async () => {
    const { db, order } = await dispatchedWithLalamove();
    const lalamove = completedLalamove();
    (lalamove.getDriver as unknown as ReturnType<typeof vi.fn>).mockImplementation(async () => ({
      name: "Juan Dela Cruz", phone: "+639181234567", plate: "ABC 1234", photo: null, location: { lat: 14.58, lng: 121.09, updatedAt: completedAt },
    }));
    expect(await lalamoveDetails(db, lalamove, order.id)).toMatchObject({
      live: true, status: "COMPLETED", distanceMeters: 5200, checkoutQuoteInCentavos: 9300,
      rider: { name: "Juan Dela Cruz", location: { lat: 14.58, lng: 121.09, updatedAt: completedAt.toISOString() } },
      podImageUrl: "https://pod.lalamove.com/1.jpg",
    });
    const down = fakeLalamove();
    (down.getOrder as unknown as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("down"));
    expect(await lalamoveDetails(db, down, order.id)).toMatchObject({ live: false, lalamoveOrderId: "LL1", stops: [] });
    expect(await lalamoveDetails(db, null, order.id)).toMatchObject({ live: false });
    const never = await fixture();
    expect(await lalamoveDetails(never.db, lalamove, never.order.id)).toBeNull();
  });
});

describe("Lalamove events arriving late or out of order", () => {
  const staff = { staffId: "s1", staffName: "Ana Reyes" };
  async function booked(status: string, noRiderAt: Date | null = null) {
    const client = await createTestDatabase(); clients.push(client);
    const db = drizzle(client);
    await db.insert(customers).values({ id: "c1", firstName: "Maria", lastName: "Santos", fullName: "Maria Santos", email: "maria@example.com", contactNumber: "09171234567", marketingOptIn: false });
    const [order] = await db.insert(orders).values({ customerId: "c1", status: "dispatched", fulfillmentMethod: "delivery", paymentMethod: "gcash", subtotalInCentavos: 50000, courier: "Lalamove" }).returning();
    await db.insert(orderLalamoveBookings).values({ id: "LL1", orderId: order.id, status, priceInCentavos: 10500, bookedById: staff.staffId, bookedByName: staff.staffName, noRiderAt });
    return { db, order };
  }
  const reporting = (status: string) => ({
    getOrder: vi.fn(async () => ({ orderId: "LL1", status, shareLink: null, priceInCentavos: 10500, driverId: null })),
    getDriver: vi.fn(), quote: vi.fn(), placeOrder: vi.fn(), cancelOrder: vi.fn(), setWebhook: vi.fn(),
  }) as unknown as LalamoveClient;

  test("a delayed ON_GOING read never turns an ended booking back into a live one", async () => {
    const { db } = await booked("EXPIRED", new Date());
    await applyLalamoveEvent(db, reporting("ON_GOING"), "LL1");
    expect((await db.select().from(orderLalamoveBookings))[0].status).toBe("EXPIRED");
  });

  test("a delayed read never undoes a COMPLETED booking either", async () => {
    const { db } = await booked("COMPLETED");
    await applyLalamoveEvent(db, reporting("PICKED_UP"), "LL1");
    expect((await db.select().from(orderLalamoveBookings))[0].status).toBe("COMPLETED");
  });

  test("ON_GOING before pickup still releases on CANCELED", async () => {
    const { db, order } = await booked("ON_GOING");
    expect(await applyLalamoveEvent(db, reporting("CANCELED"), "LL1")).toMatchObject({ released: true });
    expect((await db.select().from(orders).where(eq(orders.id, order.id)))[0].status).toBe("preparing");
  });

  test("only a booking last known before pickup releases: an unknown last status leaves the Order dispatched", async () => {
    const { db, order } = await booked("SOMETHING_NEW");
    expect(await applyLalamoveEvent(db, reporting("CANCELED"), "LL1")).toMatchObject({ released: false });
    expect((await db.select().from(orders).where(eq(orders.id, order.id)))[0].status).toBe("dispatched");
  });
});
