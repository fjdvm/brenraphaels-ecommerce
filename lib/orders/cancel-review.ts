import { and, eq, isNotNull } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { orders } from "../db/schema";

/** What the Customer sees while a Staff request to cancel their paid Order waits for a Manager in CREOMS. */
export type CancelReview = { reason: string; since: string };

/** Orders a cancellation can still be reviewed for: placed and not yet dispatched, delivered or cancelled. */
const OPEN = ["placed", "confirmed", "awaiting payment", "paid", "preparing"];

/**
 * CREOMS opens and closes the review (owner's request, 2026-12-13). Opening never changes the Order; only the same request
 * closes it, so a stale decline cannot hide a newer request. An Order already past the review (dispatched, cancelled)
 * keeps nothing.
 */
export function createCancelReviews<T extends PgQueryResultHKT, S extends Record<string, unknown>>(db: PgDatabase<T, S>) {
  async function open(orderId: number, requestId: string, reason: string) {
    const [order] = await db.select({ status: orders.status }).from(orders).where(eq(orders.id, orderId));
    if (!order) return { id: orderId, open: false };
    if (!OPEN.includes(order.status)) return { id: orderId, open: false };
    await db.update(orders).set({ cancelReviewRequestId: requestId, cancelReviewReason: reason, cancelReviewAt: new Date() }).where(eq(orders.id, orderId));
    return { id: orderId, open: true };
  }
  async function close(orderId: number, requestId: string) {
    await db.update(orders).set({ cancelReviewRequestId: null, cancelReviewReason: null, cancelReviewAt: null })
      .where(and(eq(orders.id, orderId), eq(orders.cancelReviewRequestId, requestId)));
    return { id: orderId, open: false };
  }
  return { open, close };
}

/** The Customer's Orders with a cancellation in review; an Order cancelled meanwhile shows as cancelled instead. */
export async function listCustomerCancelReviews<T extends PgQueryResultHKT, S extends Record<string, unknown>>(
  db: PgDatabase<T, S>, customerId: string,
): Promise<Map<number, CancelReview>> {
  const rows = await db.select({ id: orders.id, status: orders.status, reason: orders.cancelReviewReason, at: orders.cancelReviewAt })
    .from(orders).where(and(eq(orders.customerId, customerId), isNotNull(orders.cancelReviewRequestId)));
  return new Map(rows.filter((row) => row.reason && row.at && OPEN.includes(row.status))
    .map((row) => [row.id, { reason: row.reason!, since: row.at!.toISOString() }]));
}
