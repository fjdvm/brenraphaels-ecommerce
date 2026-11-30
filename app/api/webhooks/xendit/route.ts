import { after } from "next/server";

import { getDatabase } from "@/lib/db";
import { sendOnceAndRecord } from "@/lib/email/outcomes";
import { sendPaymentEmail } from "@/lib/email/payment-emails";
import { sendPendingCustomerNotifications } from "@/lib/notifications/outbox";
import { publishAfterCommit, publishCustomerOrderEvent } from "@/lib/orders/live-events";
import { applyXenditInvoice } from "@/lib/orders/online-payment";
import { createOrderStore } from "@/lib/orders/orders";
import { scheduleOrdersChanged } from "@/lib/orders/staff-signal";
import { createXenditClient, verifyCallbackToken, xenditConfig } from "@/lib/payments/xendit";

export const maxDuration = 15;
export const runtime = "nodejs";

/**
 * Xendit's invoice webhook (Payment Links: paid, expired, paid after expiry). The callback token proves it came from our
 * Xendit account, and the invoice is then read back from Xendit, so the body is never trusted for status or amount.
 * Answers 200 for anything handled or deliberately ignored, so Xendit does not keep retrying it.
 */
export async function POST(request: Request) {
  const config = xenditConfig();
  if (!config) return Response.json({ error: "Online payment is not set up." }, { status: 503 });
  if (!verifyCallbackToken(config, request.headers.get("x-callback-token"))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  let id: unknown;
  try {
    ({ id } = (await request.json()) as { id?: unknown });
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  // Xendit's "Test and save" sends a sample invoice that does not exist on the account.
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{6,64}$/.test(id)) return Response.json({ ok: true, ignored: "no invoice id" });

  let invoice;
  try {
    invoice = await createXenditClient(config).getInvoice(id);
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 404) return Response.json({ ok: true, ignored: "unknown invoice" });
    console.error("Xendit invoice could not be read back", error);
    return Response.json({ error: "Try again later." }, { status: 503 });
  }

  const db = getDatabase();
  const outcome = await applyXenditInvoice(db, invoice);
  if (outcome.kind === "paid") {
    scheduleOrdersChanged();
    const orderStore = createOrderStore(db);
    after(async () => {
      await publishAfterCommit(orderStore.customerIdForOrder(outcome.orderId), { type: "order.updated", orderId: String(outcome.orderId) }, publishCustomerOrderEvent);
      try {
        const [order, recipient] = await Promise.all([orderStore.getById(outcome.orderId), orderStore.customerEmailForOrder(outcome.orderId)]);
        if (order && recipient) await sendOnceAndRecord(order.id, "payment-verified", (email) => sendPaymentEmail("payment-verified", recipient, order, email));
      } catch (error) {
        console.error("Payment-verified email outcome could not be recorded", error);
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
  return Response.json({ ok: true, outcome: outcome.kind });
}
