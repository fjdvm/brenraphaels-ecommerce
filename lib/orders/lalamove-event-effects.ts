import { after } from "next/server";

import type { getDatabase } from "@/lib/db";
import { sendFulfilmentEmail } from "@/lib/email/fulfilment-emails";
import { sendOnceAndRecord } from "@/lib/email/outcomes";
import { sendPendingCustomerNotifications } from "@/lib/notifications/outbox";
import { scheduleStaffSignal } from "@/lib/notifications/staff-signal";

import type { LalamoveEventOutcome } from "./lalamove-booking";
import { publishAfterCommit, publishCustomerOrderEvent } from "./live-events";
import { createOrderStore } from "./orders";
import { scheduleOrdersChanged } from "./staff-signal";
import { createStockReservations } from "./stock-reservations";

type Db = ReturnType<typeof getDatabase>;

/** The same Completed email and in-app notification a Staff-marked delivery sends, each at most once per Order. */
async function notifyDelivered(db: Db, orderId: number) {
  const orderStore = createOrderStore(db);
  try {
    const [order, recipient] = await Promise.all([orderStore.getById(orderId), orderStore.customerEmailForOrder(orderId)]);
    if (order && recipient) await sendOnceAndRecord(order.id, "completed", (email) => sendFulfilmentEmail("completed", recipient, order, email));
  } catch (error) {
    console.error("Order-completed email outcome could not be recorded", error);
  }
}

async function sendNotifications(db: Db, orderId: number) {
  try {
    await sendPendingCustomerNotifications(db, orderId);
  } catch (error) {
    console.error("Customer Notification delivery will be retried by the cron job", error);
  }
}

/**
 * What follows an applied Lalamove event, after the response: Staff's Orders signal, the Customer's live update, and the
 * Customer's email and in-app notification. Shared by the webhook and CREOMS's read of the booking, which may be first to
 * see an "unable to deliver" (Lalamove may send no webhook for a failed drop-off).
 */
export function scheduleLalamoveEffects(db: Db, outcome: LalamoveEventOutcome): void {
  if (outcome.kind !== "updated") return;
  scheduleOrdersChanged();
  // No rider, or unable to deliver: CREOMS alerts the team (and opens a Ticket for a failed drop-off).
  if (outcome.released || outcome.failed) scheduleStaffSignal("Order");
  const orderStore = createOrderStore(db);
  if (outcome.riderChanged || outcome.delivered || outcome.released || outcome.failed) {
    after(() => publishAfterCommit(orderStore.customerIdForOrder(outcome.orderId), { type: "order.updated", orderId: String(outcome.orderId) }, publishCustomerOrderEvent));
  }
  if (outcome.delivered) after(() => notifyDelivered(db, outcome.orderId));
  if (outcome.delivered || outcome.failed) after(() => sendNotifications(db, outcome.orderId));
  // Sends the courier status Audit Event saved with the change; the cron retries it if this fails.
  after(() => createStockReservations(db).sendPending());
}
