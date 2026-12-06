import { and, desc, eq, inArray, isNull, notInArray } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { failedDeliveries, orderCancellations, tickets } from "../db/schema";
import { CUSTOMER_FAULT_REASONS } from "../refunds/cancellation-refund";

/** What the Customer can do about a failed delivery (owner's decision, 2026-12-06). */
export type FailedDeliveryOptions = {
  /** The failure was the Customer's (recipient unreachable, say) and no cancellation exists yet: they may ask for a refund. */
  canRequestRefund: boolean;
  /** The Order's open Support Ticket, where they ask for a redelivery; null opens a new one. */
  ticketId: number | null;
};

/** The options for each of the Customer's Orders with an open failed delivery. */
export async function failedDeliveryOptions<T extends PgQueryResultHKT, S extends Record<string, unknown>>(
  db: PgDatabase<T, S>, customerId: string, orderIds: readonly number[],
): Promise<Map<number, FailedDeliveryOptions>> {
  if (orderIds.length === 0) return new Map();
  const ids = [...orderIds];
  const [open, cancellations, openTickets] = await Promise.all([
    db.select({ orderId: failedDeliveries.orderId, reason: failedDeliveries.reason }).from(failedDeliveries)
      .where(and(inArray(failedDeliveries.orderId, ids), isNull(failedDeliveries.rebookedAt))).orderBy(failedDeliveries.createdAt),
    db.select({ orderId: orderCancellations.orderId }).from(orderCancellations).where(inArray(orderCancellations.orderId, ids)),
    db.select({ id: tickets.id, orderId: tickets.orderId }).from(tickets)
      .where(and(eq(tickets.customerId, customerId), inArray(tickets.orderId, ids), notInArray(tickets.status, ["completed"])))
      .orderBy(desc(tickets.id)),
  ]);
  const cancelled = new Set(cancellations.map((row) => row.orderId));
  const latest = new Map(open.map((row) => [row.orderId, row.reason]));
  const result = new Map<number, FailedDeliveryOptions>();
  for (const [orderId, reason] of latest) {
    result.set(orderId, {
      canRequestRefund: CUSTOMER_FAULT_REASONS.includes(reason) && !cancelled.has(orderId),
      ticketId: openTickets.find((ticket) => ticket.orderId === orderId)?.id ?? null,
    });
  }
  return result;
}
