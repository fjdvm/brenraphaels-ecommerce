import { after } from "next/server";

import { createLalamoveClient, lalamoveConfig } from "@/lib/couriers/lalamove";
import type { getDatabase } from "@/lib/db";
import { loadDeliveryEmailBooking, sendDeliveryEmail } from "@/lib/email/delivery-emails";
import { sendFulfilmentEmail } from "@/lib/email/fulfilment-emails";
import { sendOnceAndRecord } from "@/lib/email/outcomes";
import { sendPendingCustomerNotifications } from "@/lib/notifications/outbox";
import { scheduleStaffSignal } from "@/lib/notifications/staff-signal";

import type { DeliveryNotice, LalamoveEventOutcome } from "./lalamove-booking";
import { reconcileLalamoveBookings } from "./lalamove-reconcile";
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

/** Each delivery email once per occurrence; a failed send is kept for the retry job. */
async function sendDeliveryNotices(db: Db, orderId: number, notices: DeliveryNotice[]) {
  for (const notice of notices) {
    try {
      const [booking, recipient] = await Promise.all([loadDeliveryEmailBooking(db, notice.occurrence), createOrderStore(db).customerEmailForOrder(orderId)]);
      if (!booking || !recipient) continue;
      await sendOnceAndRecord(orderId, notice.kind, (email) => sendDeliveryEmail(notice.kind, recipient, booking, email), db, notice.occurrence);
    } catch (error) {
      console.error(`Delivery email ${notice.kind} outcome could not be recorded`, error);
    }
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
  // No rider (EXPIRED, CANCELED, REJECTED), or unable to deliver: CREOMS alerts the team (and opens a Ticket for a failed
  // drop-off). The Customer is emailed only for a failed delivery, or later by the late check (epic-crms#920).
  if (outcome.released || outcome.failed) scheduleStaffSignal("Delivery");
  const orderStore = createOrderStore(db);
  if (outcome.riderChanged || outcome.delivered || outcome.released || outcome.failed) {
    after(() => publishAfterCommit(orderStore.customerIdForOrder(outcome.orderId), { type: "order.updated", orderId: String(outcome.orderId) }, publishCustomerOrderEvent));
  }
  if (outcome.delivered) after(() => notifyDelivered(db, outcome.orderId));
  if (outcome.notices?.length) after(() => sendDeliveryNotices(db, outcome.orderId, outcome.notices ?? []));
  if (outcome.delivered || outcome.failed) after(() => sendNotifications(db, outcome.orderId));
  // Sends the courier status Audit Event saved with the change; the cron retries it if this fails.
  after(() => createStockReservations(db).sendPending());
}

/**
 * The Customer's own missed-webhook check, run when they open My orders, Delivery or Track Order (never on a timer): their
 * dispatched Lalamove Orders are read back from Lalamove and applied as the webhook would, with the same effects. Returns
 * the Orders that changed, so the page can read them again. Nothing happens when Lalamove is not set up or cannot be reached.
 */
export async function reconcileCustomerLalamove(db: Db, customerId: string, orderIds?: number[]): Promise<number[]> {
  const config = lalamoveConfig();
  if (!config) return [];
  try {
    const applied = await reconcileLalamoveBookings(db as never, createLalamoveClient(config), { customerId, orderIds });
    for (const outcome of applied) scheduleLalamoveEffects(db, outcome);
    return applied.map((outcome) => outcome.orderId);
  } catch (error) {
    console.error("The Customer's Lalamove deliveries could not be checked", error);
    return [];
  }
}
