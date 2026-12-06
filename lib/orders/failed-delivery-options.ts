import { and, desc, eq, inArray, isNull, notInArray } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { failedDeliveries, orderCancellations, tickets } from "../db/schema";
import { CUSTOMER_FAULT_REASONS } from "../refunds/cancellation-refund";
import { redeliveryFeesFor } from "./redelivery-fee";

/** What the Customer can do about a failed delivery (owner's decision, 2026-12-06). */
export type FailedDeliveryOptions = {
  /** The failure was the Customer's (recipient unreachable, say) and no cancellation exists yet: they may ask for a refund. */
  canRequestRefund: boolean;
  /** The Order's open Support Ticket, where they ask for a redelivery; null opens a new one. */
  ticketId: number | null;
  /** The redelivery fee a Manager sent: pay it while waiting; once paid, a rider is booked. */
  redeliveryFee: { amountInCentavos: number; invoiceUrl: string; status: "waiting" | "paid" | "expired" } | null;
};

/** The options for each of the Customer's Orders with an open failed delivery. */
export async function failedDeliveryOptions<T extends PgQueryResultHKT, S extends Record<string, unknown>>(
  db: PgDatabase<T, S>, customerId: string, orderIds: readonly number[],
): Promise<Map<number, FailedDeliveryOptions>> {
  if (orderIds.length === 0) return new Map();
  const ids = [...orderIds];
  const [open, cancellations, openTickets] = await Promise.all([
    db.select({ orderId: failedDeliveries.orderId, reason: failedDeliveries.reason, nextStep: failedDeliveries.nextStep }).from(failedDeliveries)
      .where(and(inArray(failedDeliveries.orderId, ids), isNull(failedDeliveries.rebookedAt))).orderBy(failedDeliveries.createdAt),
    db.select({ orderId: orderCancellations.orderId }).from(orderCancellations).where(inArray(orderCancellations.orderId, ids)),
    db.select({ id: tickets.id, orderId: tickets.orderId }).from(tickets)
      .where(and(eq(tickets.customerId, customerId), inArray(tickets.orderId, ids), notInArray(tickets.status, ["completed"])))
      .orderBy(desc(tickets.id)),
  ]);
  const cancelled = new Set(cancellations.map((row) => row.orderId));
  const fees = await redeliveryFeesFor(db as never, ids);
  const latest = new Map(open.map((row) => [row.orderId, row]));
  const result = new Map<number, FailedDeliveryOptions>();
  for (const [orderId, { reason, nextStep }] of latest) {
    const fee = fees.get(orderId);
    const feeLive = fee && (fee.status === "paid" || (fee.status === "waiting" && new Date(fee.expiresAt) > new Date()));
    result.set(orderId, {
      canRequestRefund: nextStep === "await-customer" && CUSTOMER_FAULT_REASONS.includes(reason) && !cancelled.has(orderId) && !feeLive,
      ticketId: openTickets.find((ticket) => ticket.orderId === orderId)?.id ?? null,
      redeliveryFee: fee ? { amountInCentavos: fee.amountInCentavos, invoiceUrl: fee.invoiceUrl, status: fee.status === "waiting" && !feeLive ? "expired" : fee.status } : null,
    });
  }
  return result;
}
