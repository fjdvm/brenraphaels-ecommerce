import { and, desc, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { orderLalamoveBookings } from "../db/schema";
import { LalamoveError, type LalamoveClient } from "../couriers/lalamove";
import { LALAMOVE, orderTarget, queueAudit } from "../audit/record";

type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/** A booking Lalamove still lets the shop cancel: no rider has the goods yet. */
const BEFORE_PICKUP = new Set(["ASSIGNING_DRIVER", "ON_GOING"]);

/**
 * What happened to the courier when a Manager approved cancelling a dispatched Order (epic-crms#914), shown on the approval.
 * - `cancelled`: Lalamove cancelled the booking before pickup; the goods never left the shop (the shop pays any fee).
 * - `refused`: the rider already has the goods, or Lalamove said no; they come back as a cancellation after dispatch.
 * - `none`: no Lalamove booking to cancel (a manual courier, or the booking already ended).
 */
export type CourierCancel = { outcome: "cancelled" | "refused" | "none"; reason: string | null; bookingId: string | null };

export const PICKED_UP_REASON = "The rider already picked up the goods, so Lalamove can't cancel the booking. They come back as a cancellation after dispatch.";

/**
 * Cancels the Order's latest Lalamove booking if no rider has picked the goods up yet. Called once, by the first approval of
 * the cancellation. A cancelled booking is saved as CANCELED at once, so Lalamove's own CANCELED report afterwards is not
 * read as "no rider" (which would send the Order back to packing). Lalamove refusing never undoes the approval.
 */
export async function cancelCourierBeforePickup(db: Db, lalamove: LalamoveClient | null, orderId: number): Promise<CourierCancel> {
  const [booking] = await db.select({ id: orderLalamoveBookings.id, status: orderLalamoveBookings.status }).from(orderLalamoveBookings)
    .where(eq(orderLalamoveBookings.orderId, orderId)).orderBy(desc(orderLalamoveBookings.createdAt)).limit(1);
  if (!booking) return { outcome: "none", reason: null, bookingId: null };
  if (booking.status === "PICKED_UP") return { outcome: "refused", reason: PICKED_UP_REASON, bookingId: booking.id };
  if (!BEFORE_PICKUP.has(booking.status)) return { outcome: "none", reason: null, bookingId: booking.id };
  if (!lalamove) return { outcome: "refused", reason: "Lalamove is not set up here, so the booking could not be cancelled. Cancel it in Lalamove; the goods come back as a cancellation after dispatch.", bookingId: booking.id };
  try {
    await lalamove.cancelOrder(booking.id);
  } catch (error) {
    const said = error instanceof LalamoveError ? error.message : "Lalamove did not answer.";
    return { outcome: "refused", reason: `Lalamove refused to cancel the booking: ${said} The goods come back as a cancellation after dispatch.`, bookingId: booking.id };
  }
  await db.transaction(async (tx) => {
    await tx.update(orderLalamoveBookings).set({ status: "CANCELED", updatedAt: new Date() })
      .where(and(eq(orderLalamoveBookings.id, booking.id), eq(orderLalamoveBookings.status, booking.status)));
    await queueAudit(tx as never, {
      action: "delivery.status_changed", outcome: "success", actor: LALAMOVE, target: orderTarget(orderId),
      description: `Lalamove booking ${booking.id} was cancelled before pickup because Order #${orderId}'s cancellation was approved.`,
      metadata: { bookingId: booking.id, status: "CANCELED", cancelledByShop: true },
      idempotency_key: `lalamove:${booking.id}:cancelled-by-shop`,
    });
  });
  return { outcome: "cancelled", reason: null, bookingId: booking.id };
}
