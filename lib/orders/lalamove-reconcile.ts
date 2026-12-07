import { and, asc, eq, inArray, notInArray, sql, type SQL } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import type { LalamoveClient } from "@/lib/couriers/lalamove";
import { orderLalamoveBookings, orders } from "@/lib/db/schema";

import { applyLalamoveEvent, type LalamoveEventOutcome } from "./lalamove-booking";

type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/** How many bookings one check reads from Lalamove at most, so a page load stays short. The stalest go first. */
const MAX_CHECKS = 10;
/**
 * Bookings that ended without a delivery: nothing more to catch. A COMPLETED booking is still checked while its Order is
 * dispatched, because its completion was held back (a cancel request, a cancellation or a failed delivery) and applies once
 * that is decided, for example when a Manager declines the Customer's cancel request.
 */
const ENDED = ["CANCELED", "REJECTED", "EXPIRED"];

export type ReconcileScope = { customerId?: string; orderIds?: number[] };
export type ReconciledBooking = Extract<LalamoveEventOutcome, { kind: "updated" }>;

/**
 * The missed-webhook check for Lalamove, like `reconcilePendingPayments` for Xendit: when Lalamove's webhook never reached
 * the shop, a booking Lalamove already completed leaves the Order in To receive. This reads the latest booking of each
 * dispatched Lalamove Order that did not end without a rider and applies what Lalamove reports, exactly as the webhook would (each
 * change once). It runs only when a person opens a page (My orders, Delivery, CREOMS's Orders or Delivery), never on a timer.
 * Returns only the bookings that changed. A Lalamove error leaves the Order as it was; the webhook or the next open can
 * still apply it.
 */
export async function reconcileLalamoveBookings(db: Db, client: LalamoveClient, scope: ReconcileScope = {}): Promise<ReconciledBooking[]> {
  if (scope.orderIds && scope.orderIds.length === 0) return [];
  const where: SQL[] = [
    eq(orders.status, "dispatched"),
    eq(orders.courier, "Lalamove"),
    notInArray(orderLalamoveBookings.status, ENDED),
    sql`${orderLalamoveBookings.createdAt} = (select max(x.created_at) from order_lalamove_bookings x where x.order_id = ${orders.id})`,
  ];
  if (scope.customerId) where.push(eq(orders.customerId, scope.customerId));
  if (scope.orderIds) where.push(inArray(orders.id, scope.orderIds));
  const open = await db.select({ id: orderLalamoveBookings.id, status: orderLalamoveBookings.status }).from(orderLalamoveBookings)
    .innerJoin(orders, eq(orders.id, orderLalamoveBookings.orderId))
    .where(and(...where)).orderBy(asc(orderLalamoveBookings.updatedAt)).limit(MAX_CHECKS);

  const applied: ReconciledBooking[] = [];
  for (const { id, status } of open) {
    try {
      const outcome = await applyLalamoveEvent(db, client, id);
      if (outcome.kind !== "updated") continue;
      const [saved] = await db.select({ status: orderLalamoveBookings.status }).from(orderLalamoveBookings).where(eq(orderLalamoveBookings.id, id));
      // Only a change is returned, so its effects (and CREOMS's refresh) follow once: an unchanged booking signals nothing.
      if (saved?.status !== status || outcome.delivered || outcome.released || outcome.failed || outcome.riderChanged || outcome.notices?.length) {
        applied.push(outcome);
      }
    } catch (error) {
      console.error(`Lalamove booking ${id} could not be checked; the webhook can still apply it`, error);
    }
  }
  return applied;
}

/** The whole shop's check, from CREOMS, at most once a minute however many Staff open the Orders page. */
const SHOP_WIDE_GAP_MS = 60_000;
let lastShopWideAt = 0;

export async function reconcileShopWide(db: Db, client: LalamoveClient, now: number = Date.now()): Promise<ReconciledBooking[] | null> {
  if (now - lastShopWideAt < SHOP_WIDE_GAP_MS) return null;
  lastShopWideAt = now;
  return reconcileLalamoveBookings(db, client);
}

/** Tests only: forget the last shop-wide check. */
export function resetShopWideReconcile(): void {
  lastShopWideAt = 0;
}
