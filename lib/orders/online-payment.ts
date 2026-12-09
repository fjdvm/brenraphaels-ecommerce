import { and, desc, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { customerNotifications, orders, orderXenditInvoices } from "@/lib/db/schema";
import { orderIdFromExternalId, type XenditClient, type XenditInvoice } from "@/lib/payments/xendit";

import { paymentDeadlineOf } from "./payment-deadline";
import { isPrepaid } from "./payment-methods";

type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/** Who the Order's paid fields name when Xendit confirmed the money. */
export const XENDIT_PAYER = { id: "xendit", name: "Xendit" } as const;

export class OnlinePaymentError extends Error {
  /** True when the Order already moved on (paid or closed, often in another tab): the page refreshes instead of retrying. */
  readonly stale: boolean;
  constructor(message: string, options: { stale?: boolean } = {}) {
    super(message);
    this.name = "OnlinePaymentError";
    this.stale = options.stale ?? false;
  }
}

/** What the Customer owes: the total fixed at checkout (or by Staff, for older Orders), never a figure from the browser. */
export function amountDue(order: Pick<typeof orders.$inferSelect, "totalInCentavos" | "subtotalInCentavos" | "deliveryFeeInCentavos">) {
  return order.totalInCentavos ?? order.subtotalInCentavos + (order.deliveryFeeInCentavos ?? 0);
}

/**
 * Opens (or reuses) the Xendit invoice for a confirmed prepaid Order of this Customer and returns where to send them.
 * Reusing a still-open invoice for the same amount means a double click or a second tab never makes a second invoice.
 * The Order row is locked while it is checked and the invoice made, so two clicks at the same moment (two tabs) wait
 * for each other: the second finds the first one's invoice instead of opening another payment page.
 */
export async function startOnlinePayment(
  db: Db,
  client: XenditClient,
  input: { customerId: string; orderId: number; customerEmail?: string; returnUrl: string; now?: Date },
): Promise<{ invoiceUrl: string }> {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const [order] = await tx.select().from(orders).where(and(eq(orders.id, input.orderId), eq(orders.customerId, input.customerId))).for("update");
    if (!order) throw new OnlinePaymentError("Order was not found.");
    if (!isPrepaid(order.paymentMethod)) throw new OnlinePaymentError("This Order is paid in cash on delivery.");
    if (order.status === "paid" || order.paidAt) throw new OnlinePaymentError("This Order is already paid, so there is nothing more to pay.", { stale: true });
    if (order.status !== "confirmed") {
      throw order.status === "placed"
        ? new OnlinePaymentError("The shop has not confirmed this Order yet.")
        : new OnlinePaymentError("This Order can no longer be paid online.", { stale: true });
    }
    if (order.deliveryFeeQuoteRequired) throw new OnlinePaymentError("The shop is still confirming your delivery fee.");
    const deadline = paymentDeadlineOf(order);
    if (!deadline || deadline.getTime() - now.getTime() < 60_000) throw new OnlinePaymentError("The payment deadline for this Order has passed.");
    const amount = amountDue(order);
    if (amount <= 0) throw new OnlinePaymentError("This Order has nothing to pay.");

    const existing = await tx.select().from(orderXenditInvoices).where(eq(orderXenditInvoices.orderId, order.id)).orderBy(desc(orderXenditInvoices.createdAt));
    const open = existing.find((invoice) => invoice.status === "PENDING" && invoice.amountInCentavos === amount && invoice.expiresAt > now);
    if (open) return { invoiceUrl: open.invoiceUrl };

    const invoice = await client.createInvoice({
      orderId: order.id,
      attempt: existing.length + 1,
      amountInCentavos: amount,
      paymentMethod: order.paymentMethod,
      expiresAt: deadline,
      customerEmail: input.customerEmail,
      returnUrl: input.returnUrl,
      description: `Bren Raphael's Order #${order.id}`,
    });
    await tx.insert(orderXenditInvoices).values({
      id: invoice.id, orderId: order.id, amountInCentavos: invoice.amountInCentavos, status: invoice.status,
      invoiceUrl: invoice.invoiceUrl, expiresAt: invoice.expiresAt,
    }).onConflictDoNothing();
    return { invoiceUrl: invoice.invoiceUrl };
  });
}

export type InvoiceOutcome =
  | { kind: "paid"; orderId: number }
  | { kind: "needs-manager-review"; orderId: number }
  | { kind: "replayed"; orderId: number }
  | { kind: "recorded"; orderId: number }
  | { kind: "ignored"; reason: string };

const PAID = new Set(["PAID", "SETTLED"]);

/**
 * Applies what Xendit says about one invoice, read back from Xendit itself rather than trusted from the webhook body.
 * The Order moves to paid at most once; a repeat of the same event changes nothing. Money that arrives after the
 * Order was cancelled, or for a different amount, is flagged for a Manager to refund or settle and never reopens the Order.
 */
export async function applyXenditInvoice(db: Db, invoice: XenditInvoice): Promise<InvoiceOutcome> {
  const orderId = orderIdFromExternalId(invoice.externalId);
  if (orderId === null) return { kind: "ignored", reason: "not one of our invoices" };

  return db.transaction(async (transaction) => {
    const [order] = await transaction.select().from(orders).where(eq(orders.id, orderId)).for("update");
    if (!order) return { kind: "ignored", reason: "Order not found" } as const;
    const [saved] = await transaction.select().from(orderXenditInvoices).where(eq(orderXenditInvoices.id, invoice.id)).for("update");
    if (saved && saved.orderId !== orderId) return { kind: "ignored", reason: "invoice belongs to another Order" } as const;
    const alreadyPaid = saved !== undefined && PAID.has(saved.status);
    const paidNow = PAID.has(invoice.status);

    const row = {
      status: invoice.status,
      paidAt: invoice.paidAt,
      paidAmountInCentavos: invoice.paidAmountInCentavos,
      paymentChannel: invoice.paymentChannel,
      updatedAt: new Date(),
    };
    if (saved) await transaction.update(orderXenditInvoices).set(row).where(eq(orderXenditInvoices.id, invoice.id));
    else await transaction.insert(orderXenditInvoices).values({
      id: invoice.id, orderId, amountInCentavos: invoice.amountInCentavos, invoiceUrl: invoice.invoiceUrl, expiresAt: invoice.expiresAt, ...row,
    });

    if (!paidNow) return { kind: "recorded", orderId } as const;
    if (alreadyPaid || order.status === "paid" || order.paidAt) return { kind: "replayed", orderId } as const;

    const paidAmount = invoice.paidAmountInCentavos ?? invoice.amountInCentavos;
    if (order.status === "cancelled" || !["confirmed", "awaiting payment"].includes(order.status) || paidAmount !== amountDue(order)) {
      await transaction.update(orderXenditInvoices).set({ needsManagerReview: true }).where(eq(orderXenditInvoices.id, invoice.id));
      return { kind: "needs-manager-review", orderId } as const;
    }

    await transaction.update(orders).set({
      status: "paid", paidById: XENDIT_PAYER.id, paidByName: XENDIT_PAYER.name, paidAt: invoice.paidAt ?? new Date(),
    }).where(eq(orders.id, orderId));
    await transaction.insert(customerNotifications).values({
      idempotencyKey: `order.payment-received:${orderId}`, orderId, customerId: order.customerId,
      type: "order.payment-received", title: `Payment received for Order #${orderId}`,
      body: "Thank you! Your payment went through and the shop is preparing your Order. Your receipt is in your email.",
      link: `/checkout/placed/${orderId}`,
    }).onConflictDoNothing();
    return { kind: "paid", orderId } as const;
  });
}
