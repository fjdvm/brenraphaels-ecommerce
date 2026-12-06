import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { after } from "next/server";

import { orderTarget, recordAudit, XENDIT } from "@/lib/audit/record";
import { orders, orderXenditInvoices } from "@/lib/db/schema";
import { sendOnceAndRecord } from "@/lib/email/outcomes";
import { sendPaymentEmail } from "@/lib/email/payment-emails";
import { sendPendingCustomerNotifications } from "@/lib/notifications/outbox";
import type { XenditClient, XenditInvoice } from "@/lib/payments/xendit";

import { publishAfterCommit, publishCustomerOrderEvent } from "./live-events";
import { applyXenditInvoice, type InvoiceOutcome } from "./online-payment";
import { createOrderStore } from "./orders";
import { scheduleOrdersChanged } from "./staff-signal";

type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/**
 * Applies an invoice read back from Xendit, then does what follows a payment: the audit entry under Xendit, the staff
 * signal, the live update and the receipt email. The webhook and the late-payment check share it, so a payment settles
 * the same way whichever arrives first; a repeat changes nothing.
 */
export async function settleXenditInvoice(db: Db, invoice: XenditInvoice): Promise<InvoiceOutcome> {
  const outcome = await applyXenditInvoice(db, invoice);
  // #841: what Xendit reported, under Xendit; never the payment reference. A replay or an ignored invoice records nothing.
  const expired = outcome.kind === "recorded" && invoice.status === "EXPIRED";
  if (outcome.kind === "paid" || outcome.kind === "needs-manager-review" || expired) {
    const orderId = (outcome as { orderId: number }).orderId;
    await recordAudit({
      action: expired ? "payment.expired" : "payment.completed", outcome: outcome.kind === "needs-manager-review" ? "failure" : "success",
      actor: XENDIT, target: orderTarget(orderId),
      description: expired ? `Xendit's payment page for Order #${orderId} expired unpaid.`
        : outcome.kind === "paid" ? `Xendit reported Order #${orderId} paid.`
        : `Xendit reported a payment for Order #${orderId} that needs a Manager: the Order was cancelled or the amount differs.`,
      customer_description: expired ? `The payment page for Order #${orderId} expired.` : outcome.kind === "paid" ? `Your payment for Order #${orderId} was received.` : undefined,
      metadata: { invoiceId: invoice.id, status: invoice.status, channel: invoice.paymentChannel ?? null, amountInCentavos: invoice.paidAmountInCentavos ?? invoice.amountInCentavos },
      idempotency_key: `xendit-invoice:${invoice.id}:${expired ? "expired" : outcome.kind}`,
    }, db);
  }
  if (outcome.kind === "paid") {
    scheduleOrdersChanged();
    const orderStore = createOrderStore(db);
    after(async () => {
      await publishAfterCommit(orderStore.customerIdForOrder(outcome.orderId), { type: "order.updated", orderId: String(outcome.orderId) }, publishCustomerOrderEvent);
      try {
        const [order, recipient] = await Promise.all([orderStore.getById(outcome.orderId), orderStore.customerEmailForOrder(outcome.orderId)]);
        if (order && recipient) await sendOnceAndRecord(order.id, "payment-receipt", (email) => sendPaymentEmail("payment-receipt", recipient, order, email));
      } catch (error) {
        console.error("Payment receipt email outcome could not be recorded", error);
      }
      try {
        await sendPendingCustomerNotifications(db, outcome.orderId);
      } catch (error) {
        console.error("Customer Notification delivery will be retried by the cron job", error);
      }
    });
  } else if (outcome.kind === "needs-manager-review") {
    scheduleOrdersChanged();
    console.error(`Xendit payment for Order #${outcome.orderId} needs a Manager: the Order was cancelled or the amount differs.`);
  }
  return outcome;
}

/** How many invoices one check reads from Xendit at most, so a page load or a cron run stays short. */
const MAX_CHECKS = 10;

/**
 * The late-payment check: when Xendit's webhook was late or the Customer's connection dropped on the way back, an Order
 * paid on Xendit still sits in To pay. This asks Xendit about the Order's waiting invoices and settles any that changed.
 * It runs only on a person's action (opening the Order, Pay now) or the scheduled expiry, never on a timer in a browser.
 * Returns the Orders that moved to paid. A Xendit error leaves the Order as it was; the webhook can still settle it.
 */
export async function reconcilePendingPayments(db: Db, client: XenditClient, scope: { orderIds: number[]; customerId?: string } | { overdue: Date }): Promise<number[]> {
  const where: SQL[] = [eq(orderXenditInvoices.status, "PENDING"), inArray(orders.status, ["confirmed", "awaiting payment"])];
  if ("overdue" in scope) {
    where.push(sql`coalesce(${orders.paymentDeadlineAt}, ${orders.confirmedAt} + interval '24 hours') <= ${scope.overdue.toISOString()}::timestamptz`);
  } else {
    if (scope.orderIds.length === 0) return [];
    where.push(inArray(orders.id, scope.orderIds));
    if (scope.customerId) where.push(eq(orders.customerId, scope.customerId));
  }
  const pending = await db.select({ id: orderXenditInvoices.id }).from(orderXenditInvoices)
    .innerJoin(orders, eq(orders.id, orderXenditInvoices.orderId))
    .where(and(...where)).limit(MAX_CHECKS);
  const paid: number[] = [];
  for (const { id } of pending) {
    try {
      const invoice = await client.getInvoice(id);
      if (invoice.status === "PENDING") continue;
      const outcome = await settleXenditInvoice(db, invoice);
      if (outcome.kind === "paid") paid.push(outcome.orderId);
    } catch (error) {
      console.error(`Xendit invoice ${id} could not be checked; the webhook can still settle it`, error);
    }
  }
  return paid;
}
