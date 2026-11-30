import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { FakeShopStock } from "./helpers/fake-shop-stock";
import { cartLines, customerNotifications, customers, orders, products, seniorPwdVerifications, sizes } from "../lib/db/schema";
import { renderPaymentEmail } from "../lib/email/payment-emails";
import { createCartStore } from "../lib/orders/cart";
import { applyXenditInvoice, startOnlinePayment } from "../lib/orders/online-payment";
import { createOrderStore, type PlaceOrderInput } from "../lib/orders/orders";
import { PAY_FIRST_NEEDS_QUOTE } from "../lib/orders/pay-first";
import type { XenditClient, XenditInvoice } from "../lib/payments/xendit";
import { DEFAULT_DISCOUNT_RULE } from "../lib/senior-pwd/discount-rule";
import { createTestDatabase } from "./helpers/test-database";

vi.mock("../lib/orders/stock", async (importOriginal) => ({ ...await importOriginal<typeof import("../lib/orders/stock")>(), gatewayShopStock: () => new FakeShopStock() }));
vi.mock("../lib/email/brevo-transport", () => ({
  createBrevoTransport: () => ({ transport: { sendMail: vi.fn(async () => {}) }, sender: "shop@example.com" }),
  requiredEnvironment: () => "https://shop.example.com",
}));

const WINDOW_HOURS = 6;
let client: PGlite;

beforeEach(async () => {
  client = await createTestDatabase();
  const db = drizzle(client);
  await db.insert(customers).values({ id: "c1", firstName: "Jane", lastName: "Doe", fullName: "Jane Doe", email: "jane@example.com", contactNumber: "09171234567", marketingOptIn: false });
  await db.insert(products).values({ slug: "ube-jam", name: "Ube Jam", description: "Ube jam." });
  await db.insert(sizes).values({ productSlug: "ube-jam", label: "250g", priceInCentavos: 21900, available: true });
  await client.exec("insert into addresses (customer_id, label, street, barangay, city, province, postal_code, country, is_default) values ('c1', 'Home', '1 Main St', 'San Jose', 'Pasig', 'Metro Manila', '1600', 'Philippines', true)");
});
afterEach(async () => { await client.close(); });

async function place(input: Partial<PlaceOrderInput>, threshold: number | null = null) {
  const db = drizzle(client);
  const sizeId = (await client.query<{ id: number }>("select id from sizes")).rows[0].id;
  await createCartStore(db).addSize("c1", sizeId, 1);
  const addressId = (await client.query<{ id: number }>("select id from addresses")).rows[0].id;
  const store = createOrderStore(db, undefined, undefined, () => {}, async () => threshold, async () => WINDOW_HOURS, async () => DEFAULT_DISCOUNT_RULE);
  const order = await store.place("c1", { fulfillmentMethod: "delivery", paymentMethod: "gcash", addressId, payFirst: true, ...input });
  const [row] = await db.select().from(orders).where(eq(orders.id, order.id));
  return { db, store, order, row };
}

describe("pay first: an online Order is placed with its final amounts", () => {
  test("the Lalamove quote becomes the fee, the total is fixed and the payment window starts, with no Staff step", async () => {
    const before = Date.now();
    const { db, order, row } = await place({ lalamoveQuoteInCentavos: 13600 });
    expect(row).toMatchObject({ status: "confirmed", deliveryFeeInCentavos: 13600, approvedDiscountInCentavos: 0, totalInCentavos: 35500 });
    expect(row.confirmedAt!.getTime()).toBeGreaterThanOrEqual(before);
    expect(row.paymentDeadlineAt!.getTime() - row.confirmedAt!.getTime()).toBe(WINDOW_HOURS * 3_600_000);
    expect(order).toMatchObject({ status: "confirmed", totalInCentavos: 35500 });
    const [note] = await db.select().from(customerNotifications);
    expect(note).toMatchObject({ type: "order.payment-needed", body: expect.stringContaining("Xendit") });
  });

  test("without a quote it refuses, places nothing and keeps the Cart", async () => {
    await expect(place({})).rejects.toThrow(PAY_FIRST_NEEDS_QUOTE);
    const db = drizzle(client);
    expect(await db.select().from(orders)).toHaveLength(0);
    expect(await db.select().from(cartLines)).toHaveLength(1);
  });

  test("free delivery needs no quote: the fee is ₱0", async () => {
    const { row } = await place({}, 10_000);
    expect(row).toMatchObject({ status: "confirmed", freeDelivery: true, deliveryFeeInCentavos: 0, totalInCentavos: 21900 });
  });

  test("Cash on Delivery still waits for the shop", async () => {
    const { row } = await place({ paymentMethod: "cash-on-delivery", payFirst: false, lalamoveQuoteInCentavos: 13600 });
    expect(row).toMatchObject({ status: "placed", confirmedAt: null, deliveryFeeInCentavos: null, totalInCentavos: null });
  });
});

describe("pay first with a Senior/PWD ID", () => {
  async function verification(status: "approved" | "pending") {
    const [v] = await drizzle(client).insert(seniorPwdVerifications).values({ customerId: "c1", idType: "senior", idHash: "same-id", status, expiresOn: "2099-01-01" }).returning();
    return v.id;
  }

  test("an approved ID gets the discount held to what is left of the weekly limit", async () => {
    const v = await verification("approved");
    // ₱120 of the ₱125 weekly limit was already used this week.
    await client.query("insert into orders (customer_id, fulfillment_method, payment_method, status, subtotal_in_centavos, senior_pwd_verification_id, approved_discount_in_centavos, confirmed_at) values ('c1','delivery','cash-on-delivery','confirmed',100000,$1,12000, now())", [v]);
    const { row } = await place({ lalamoveQuoteInCentavos: 13600 });
    expect(row).toMatchObject({ approvedDiscountInCentavos: 500, totalInCentavos: 21900 - 500 + 13600, seniorPwdReductionReason: expect.stringMatching(/weekly limit/) });
  });

  test("an ID still being checked pays full price", async () => {
    await verification("pending");
    const { row } = await place({ lalamoveQuoteInCentavos: 13600 });
    expect(row).toMatchObject({ seniorPwdVerificationId: null, approvedDiscountInCentavos: 0, totalInCentavos: 35500 });
  });
});

describe("pay first through Xendit", () => {
  const paid = (orderId: number, patch: Partial<XenditInvoice> = {}): XenditInvoice => ({
    id: "inv_1", externalId: `order-${orderId}`, status: "PAID", amountInCentavos: 35500, invoiceUrl: "https://checkout-staging.xendit.co/web/inv_1",
    expiresAt: new Date(Date.now() + 3_600_000), paidAt: new Date("2026-11-30T05:00:00Z"), paidAmountInCentavos: 35500, paymentChannel: "GCASH", ...patch,
  });

  test("opens the invoice at once, turns paid with no Staff step, and the receipt shows what was paid", async () => {
    const { db, store, order } = await place({ lalamoveQuoteInCentavos: 13600 });
    const xendit = {
      createInvoice: vi.fn(async (input: { orderId: number; amountInCentavos: number }) => ({ ...paid(input.orderId), status: "PENDING", paidAt: null, paidAmountInCentavos: null, amountInCentavos: input.amountInCentavos })),
      getInvoice: vi.fn(),
    } as unknown as XenditClient & { createInvoice: ReturnType<typeof vi.fn> };
    const { invoiceUrl } = await startOnlinePayment(db, xendit, { customerId: "c1", orderId: order.id, returnUrl: `https://shop/checkout/placed/${order.id}` });
    expect(invoiceUrl).toMatch(/xendit/);
    expect(xendit.createInvoice.mock.calls[0][0]).toMatchObject({ amountInCentavos: 35500, returnUrl: `https://shop/checkout/placed/${order.id}` });

    await expect(applyXenditInvoice(db, paid(order.id))).resolves.toEqual({ kind: "paid", orderId: order.id });
    const received = (await db.select().from(customerNotifications)).find((n) => n.type === "order.payment-received");
    expect(received).toMatchObject({ link: `/checkout/placed/${order.id}` });

    const after = await store.getById(order.id);
    expect(after).toMatchObject({ status: "paid", onlinePayment: { invoiceId: "inv_1", channel: "GCASH", amountInCentavos: 35500 } });
    const receipt = renderPaymentEmail("payment-receipt", after!);
    expect(receipt.subject).toBe(`Receipt for Order #${order.id}`);
    expect(receipt.text).toContain("Total paid: ₱355");
    expect(receipt.text).toContain("Paid with: GCash via Xendit");
    expect(receipt.text).toContain("Xendit reference: inv_1");
    expect(receipt.text).toContain("Paid on: Nov 30, 2026 · 1:00 PM (PH time)");
    expect(receipt.text).toContain("Delivery fee: ₱136");
  });
});
