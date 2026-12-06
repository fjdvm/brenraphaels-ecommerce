import { drizzle } from "drizzle-orm/pglite";
import { afterEach, expect, test } from "vitest";

import { customers, failedDeliveries, orderRedeliveryFees, orders } from "../lib/db/schema";
import { applyOldRedeliveryInvoice, isRedeliveryExternalId } from "../lib/orders/old-redelivery-fee";
import type { XenditInvoice } from "../lib/payments/xendit";
import { createTestDatabase } from "./helpers/test-database";

const clients: Awaited<ReturnType<typeof createTestDatabase>>[] = [];
afterEach(async () => { for (const client of clients.splice(0)) await client.close(); });

async function oldFee() {
  const client = await createTestDatabase(); clients.push(client);
  const db = drizzle(client);
  await db.insert(customers).values({ id: "c1", firstName: "Maria", lastName: "Santos", fullName: "Maria Santos", email: "maria@example.com", contactNumber: "09171234567", marketingOptIn: false });
  const [order] = await db.insert(orders).values({ customerId: "c1", status: "dispatched", fulfillmentMethod: "delivery", paymentMethod: "gcash", subtotalInCentavos: 38000, paidAt: new Date() }).returning();
  await db.insert(failedDeliveries).values({ id: "f1", orderId: order.id, reason: "Recipient unreachable", nextStep: "await-customer", customerMessage: "We couldn't reach you.", staffId: "lalamove", staffName: "Lalamove", source: "lalamove", lalamoveBookingId: "LL1" });
  await db.insert(orderRedeliveryFees).values({
    id: "fee-1", orderId: order.id, failedDeliveryId: "f1", amountInCentavos: 14400, xenditInvoiceId: "inv_9", externalId: `redeliver-${order.id}-1`,
    invoiceUrl: "https://checkout-staging.xendit.co/web/inv_9", expiresAt: new Date(Date.now() + 86_400_000), requestedById: "m1", requestedByName: "Lea Cruz",
  });
  const invoice = (patch: Partial<XenditInvoice>): XenditInvoice => ({
    id: "inv_9", externalId: `redeliver-${order.id}-1`, status: "PENDING", amountInCentavos: 14400, invoiceUrl: "https://checkout-staging.xendit.co/web/inv_9",
    expiresAt: new Date(), paidAt: null, paidAmountInCentavos: null, paymentChannel: null, ...patch,
  });
  return { db, order, invoice };
}

test("old redelivery links are still recognised", () => {
  expect(isRedeliveryExternalId("redeliver-12-1")).toBe(true);
  expect(isRedeliveryExternalId("order-12")).toBe(false);
});

test("a late payment for an old redelivery link goes to Manager review, once, and never clears the failed delivery for a rebook", async () => {
  const { db, order, invoice } = await oldFee();
  const paid = invoice({ status: "PAID", paidAt: new Date("2026-12-08T02:00:00Z"), paidAmountInCentavos: 14400 });
  expect(await applyOldRedeliveryInvoice(db, paid)).toEqual({ kind: "needs-manager-review", orderId: order.id });
  expect(await applyOldRedeliveryInvoice(db, paid)).toEqual({ kind: "replayed", orderId: order.id });
  expect(await db.select().from(orderRedeliveryFees)).toEqual([expect.objectContaining({ status: "paid", needsManagerReview: true, paidAt: new Date("2026-12-08T02:00:00Z") })]);
  expect(await db.select().from(failedDeliveries)).toEqual([expect.objectContaining({ nextStep: "await-customer", rebookedAt: null })]);
});

test("an expired old link is recorded, and an unknown invoice is ignored", async () => {
  const { db, invoice } = await oldFee();
  expect(await applyOldRedeliveryInvoice(db, invoice({ status: "EXPIRED" }))).toMatchObject({ kind: "recorded" });
  expect(await db.select().from(orderRedeliveryFees)).toEqual([expect.objectContaining({ status: "expired", needsManagerReview: false })]);
  expect(await applyOldRedeliveryInvoice(db, invoice({ id: "inv_other" }))).toEqual({ kind: "ignored", reason: "not one of our redelivery fees" });
});
