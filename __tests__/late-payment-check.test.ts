import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { customers } from "../lib/db/schema";
import type { XenditClient, XenditInvoice } from "../lib/payments/xendit";
import { createTestDatabase } from "./helpers/test-database";

const { recordAudit } = vi.hoisted(() => ({ recordAudit: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("../lib/audit/record", async (importOriginal) => ({ ...await importOriginal<typeof import("../lib/audit/record")>(), recordAudit }));
vi.mock("../lib/orders/staff-signal", () => ({ scheduleOrdersChanged: vi.fn() }));

let client: PGlite;
beforeEach(async () => {
  client = await createTestDatabase();
  await drizzle(client).insert(customers).values({ id: "customer-1", firstName: "Jane", lastName: "Doe", fullName: "Jane Doe", email: "jane@example.com", contactNumber: "09171234567", marketingOptIn: false });
});
afterEach(async () => { await client.close(); vi.clearAllMocks(); });

async function toPayOrder(invoiceId: string) {
  const { rows } = await client.query<{ id: number }>(
    "insert into orders (customer_id, fulfillment_method, payment_method, status, subtotal_in_centavos, total_in_centavos, confirmed_at, payment_deadline_at) values ('customer-1','delivery','gcash','confirmed',21900,21900, now() - interval '2 days', now() - interval '1 day') returning id");
  const id = rows[0].id;
  await client.query("insert into order_xendit_invoices (id, order_id, amount_in_centavos, status, invoice_url, expires_at) values ($1, $2, 21900, 'PENDING', 'https://checkout.xendit.co/x', now() + interval '1 day')", [invoiceId, id]);
  return id;
}

function xendit(status: string, orderId: number, getInvoice = vi.fn()) {
  getInvoice.mockImplementation(async (id: string): Promise<XenditInvoice> => ({
    id, externalId: `order-${orderId}`, status, amountInCentavos: 21900, paidAmountInCentavos: status === "PAID" ? 21900 : null,
    paidAt: status === "PAID" ? new Date() : null, paymentChannel: status === "PAID" ? "GCASH" : null, invoiceUrl: "https://checkout.xendit.co/x", expiresAt: new Date(),
  } as XenditInvoice));
  return { getInvoice } as unknown as XenditClient;
}
const statusOf = async (id: number) => (await client.query<{ status: string }>("select status from orders where id=$1", [id])).rows[0].status;

describe("the late-payment check", () => {
  test("a payment Xendit took while its webhook was late moves the Order from To pay to To ship, once", async () => {
    const { reconcilePendingPayments } = await import("../lib/orders/settle-invoice");
    const id = await toPayOrder("inv_late_1");
    const db = drizzle(client);
    expect(await reconcilePendingPayments(db, xendit("PAID", id), { orderIds: [id], customerId: "customer-1" })).toEqual([id]);
    expect(await statusOf(id)).toBe("paid");
    expect(recordAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "payment.completed" }), db);
    // The invoice is no longer PENDING, so a second look asks Xendit nothing.
    const again = vi.fn();
    expect(await reconcilePendingPayments(db, xendit("PAID", id, again), { orderIds: [id] })).toEqual([]);
    expect(again).not.toHaveBeenCalled();
  });

  test("a still-waiting invoice leaves the Order in To pay", async () => {
    const { reconcilePendingPayments } = await import("../lib/orders/settle-invoice");
    const id = await toPayOrder("inv_wait_1");
    expect(await reconcilePendingPayments(drizzle(client), xendit("PENDING", id), { orderIds: [id] })).toEqual([]);
    expect(await statusOf(id)).toBe("confirmed");
  });

  test("only the Customer's own Orders are checked from their pages", async () => {
    const { reconcilePendingPayments } = await import("../lib/orders/settle-invoice");
    const id = await toPayOrder("inv_own_1");
    const getInvoice = vi.fn();
    expect(await reconcilePendingPayments(drizzle(client), xendit("PAID", id, getInvoice), { orderIds: [id], customerId: "someone-else" })).toEqual([]);
    expect(getInvoice).not.toHaveBeenCalled();
  });

  test("the expiry job settles an overdue Order Xendit already took money for, so it is never auto-cancelled", async () => {
    const { reconcilePendingPayments } = await import("../lib/orders/settle-invoice");
    const id = await toPayOrder("inv_overdue_1");
    expect(await reconcilePendingPayments(drizzle(client), xendit("PAID", id), { overdue: new Date() })).toEqual([id]);
    expect(await statusOf(id)).toBe("paid");
  });

  test("a Xendit error leaves the Order as it was", async () => {
    const { reconcilePendingPayments } = await import("../lib/orders/settle-invoice");
    const id = await toPayOrder("inv_err_1");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = { getInvoice: vi.fn().mockRejectedValue(new Error("timeout")) } as unknown as XenditClient;
    expect(await reconcilePendingPayments(drizzle(client), failing, { orderIds: [id] })).toEqual([]);
    expect(await statusOf(id)).toBe("confirmed");
  });
});
