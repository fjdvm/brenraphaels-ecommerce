import { after } from "next/server";

import { createLalamoveClient, lalamoveConfig } from "@/lib/couriers/lalamove";
import { getDatabase } from "@/lib/db";
import { sendFulfilmentEmail } from "@/lib/email/fulfilment-emails";
import { sendOnceAndRecord } from "@/lib/email/outcomes";
import { sendPendingCustomerNotifications } from "@/lib/notifications/outbox";
import { scheduleStaffSignal } from "@/lib/notifications/staff-signal";
import { applyLalamoveEvent } from "@/lib/orders/lalamove-booking";
import { publishAfterCommit, publishCustomerOrderEvent } from "@/lib/orders/live-events";
import { createOrderStore } from "@/lib/orders/orders";
import { scheduleOrdersChanged } from "@/lib/orders/staff-signal";
import { createStockReservations } from "@/lib/orders/stock-reservations";

export const runtime = "nodejs";

/** The same Completed email and in-app notification a Staff-marked delivery sends, each at most once per Order. */
async function notifyDelivered(db: ReturnType<typeof getDatabase>, orderId: number) {
  const orderStore = createOrderStore(db);
  try {
    const [order, recipient] = await Promise.all([orderStore.getById(orderId), orderStore.customerEmailForOrder(orderId)]);
    if (order && recipient) await sendOnceAndRecord(order.id, "completed", (email) => sendFulfilmentEmail("completed", recipient, order, email));
  } catch (error) {
    console.error("Order-completed email outcome could not be recorded", error);
  }
  try {
    await sendPendingCustomerNotifications(db, orderId);
  } catch (error) {
    console.error("Customer Notification delivery will be retried by the cron job", error);
  }
}
export const maxDuration = 15;

/**
 * Lalamove's webhook (driver assigned, status changed). The body must name our API key and one of our bookings; the booking
 * is then read back from Lalamove, so nothing in the body is trusted. Lalamove's registration check sends an empty or sample
 * body, which gets a plain 200.
 */
export async function POST(request: Request) {
  const config = lalamoveConfig();
  if (!config) return Response.json({ ok: true, ignored: "not set up" });
  let payload: { apiKey?: unknown; data?: { order?: { orderId?: unknown }; orderId?: unknown } } = {};
  try {
    payload = await request.json();
  } catch {
    return Response.json({ ok: true, ignored: "no body" });
  }
  if (payload.apiKey !== undefined && payload.apiKey !== config.apiKey) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const lalamoveOrderId = payload.data?.order?.orderId ?? payload.data?.orderId;
  if (typeof lalamoveOrderId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(lalamoveOrderId)) return Response.json({ ok: true, ignored: "no order id" });

  try {
    const db = getDatabase();
    const outcome = await applyLalamoveEvent(db, createLalamoveClient(config), lalamoveOrderId);
    if (outcome.kind === "updated") {
      scheduleOrdersChanged();
      // No rider: CREOMS alerts everyone holding Fulfilment and the Customer's Order shows Preparing again.
      if (outcome.released) scheduleStaffSignal("Order");
      if (outcome.riderChanged || outcome.delivered || outcome.released) {
        const orderStore = createOrderStore(db);
        after(() => publishAfterCommit(orderStore.customerIdForOrder(outcome.orderId), { type: "order.updated", orderId: String(outcome.orderId) }, publishCustomerOrderEvent));
      }
      if (outcome.delivered) after(() => notifyDelivered(db, outcome.orderId));
      // Sends the courier status Audit Event saved with the change; the cron retries it if this fails.
      after(() => createStockReservations(db).sendPending());
    }
    return Response.json({ ok: true, outcome: outcome.kind });
  } catch (error) {
    console.error("Lalamove event could not be applied", error);
    return Response.json({ error: "Try again later." }, { status: 503 });
  }
}
