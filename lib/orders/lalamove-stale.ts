import { and, asc, eq, isNull, lt, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import type { LalamoveClient } from "@/lib/couriers/lalamove";
import { orderLalamoveBookings, orders } from "@/lib/db/schema";

import { applyLalamoveEvent, blocksCourierDelivery } from "./lalamove-booking";
import type { ReconciledBooking } from "./lalamove-reconcile";

type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/** How long a booking may stay "finding a rider" before the shop cancels it. Fixed in code. */
export const STALE_BOOKING_MINUTES = 10;
/** Bookings one run cancels at most, the stalest first; the next run takes the rest. */
const MAX_CANCELS = 10;

/**
 * A rejected booking (owner's decision, 2026-12-07): Lalamove's portal can show a booking Rejected while its API still
 * reports ASSIGNING_DRIVER and sends no webhook, which left the Order in To receive with nothing to press. So a dispatched
 * Order's latest booking still finding a rider, with no rider, after `STALE_BOOKING_MINUTES` is cancelled with Lalamove, and
 * the existing no-rider release sends the Order back to Preparing (To ship) for Staff to dispatch or book again.
 *
 * Run by the 5-minute Lalamove cron, never by the app. Each booking is read back first: one that found a rider or ended in
 * the meantime is applied as its webhook would be and not cancelled. An Order held by a cancel request or a cancellation is
 * left for the Manager. A cancel Lalamove refuses is logged and tried again on the next run. Returns the changed bookings.
 */
export async function cancelStaleBookings(db: Db, client: LalamoveClient, now: Date = new Date()): Promise<ReconciledBooking[]> {
  const cutoff = new Date(now.getTime() - STALE_BOOKING_MINUTES * 60_000);
  const stale = await db.select({ id: orderLalamoveBookings.id, orderId: orderLalamoveBookings.orderId })
    .from(orderLalamoveBookings)
    .innerJoin(orders, eq(orders.id, orderLalamoveBookings.orderId))
    .where(and(
      eq(orders.status, "dispatched"),
      eq(orders.courier, "Lalamove"),
      eq(orderLalamoveBookings.status, "ASSIGNING_DRIVER"),
      or(isNull(orderLalamoveBookings.driverId), eq(orderLalamoveBookings.driverId, "")),
      lt(orderLalamoveBookings.createdAt, cutoff),
      sql`${orderLalamoveBookings.createdAt} = (select max(x.created_at) from order_lalamove_bookings x where x.order_id = ${orders.id})`,
    ))
    .orderBy(asc(orderLalamoveBookings.createdAt)).limit(MAX_CANCELS);

  const applied: ReconciledBooking[] = [];
  for (const { id, orderId } of stale) {
    try {
      const outcome = await closeDeadBooking(db, client, id, orderId);
      if (outcome) applied.push(outcome);
    } catch (error) {
      console.error(`Lalamove booking ${id} for Order #${orderId} could not be cancelled; the next run tries again`, error);
    }
  }
  return applied;
}

/**
 * Closes one booking that has no rider and will get none, then applies it: the no-rider release sends a dispatched Order
 * back to Preparing (To ship). The booking is read back first; one that found a rider or already ended is only applied.
 * An Order held by a cancel request or a cancellation, or a booking that is not the Order's latest, is left alone (null).
 */
export async function closeDeadBooking(db: Db, client: LalamoveClient, bookingId: string, orderId: number): Promise<ReconciledBooking | null> {
  if (await blocksCourierDelivery(db, orderId, bookingId)) return null;
  const booking = await client.getOrder(bookingId);
  if (booking.status === "ASSIGNING_DRIVER" && !booking.driverId) await client.cancelOrder(bookingId);
  const outcome = await applyLalamoveEvent(db, client, bookingId);
  return outcome.kind === "updated" ? outcome : null;
}

/** Statuses Lalamove's webhook may report for a booking that ended with no rider: REJECTED is the second rider turning it down. */
const ENDED_IN_WEBHOOK = new Set(["REJECTED", "CANCELED", "EXPIRED"]);

/**
 * A webhook saying the booking ended with no rider (owner's decision, 2026-12-07: back to To ship as soon as the second
 * rider rejects). Lalamove's API can still read ASSIGNING_DRIVER after that, so reading back alone would miss it: the dead
 * booking is closed with Lalamove and the Order released at once. Only for a saved booking still finding a rider with no
 * rider; anything else is applied as an ordinary webhook (null here).
 */
export async function closeRejectedBooking(db: Db, client: LalamoveClient, bookingId: string, reportedStatus: string): Promise<ReconciledBooking | null> {
  if (!ENDED_IN_WEBHOOK.has(reportedStatus)) return null;
  const [saved] = await db.select().from(orderLalamoveBookings).where(eq(orderLalamoveBookings.id, bookingId));
  if (!saved || saved.status !== "ASSIGNING_DRIVER" || saved.driverId) return null;
  return closeDeadBooking(db, client, bookingId, saved.orderId);
}
