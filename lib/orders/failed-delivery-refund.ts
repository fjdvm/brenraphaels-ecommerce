import { desc, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { customerActor, orderTarget, queueAudit } from "../audit/record";
import { customerRefundDestinations, failedDeliveries, orderCancellations, orders } from "../db/schema";
import type { RefundDestination } from "../returns/refund-destination";
import { failedDeliveryCancellationReason, isUnreachable, LALAMOVE_FAILED_REASON, openFailedDeliveryCancellation } from "./lalamove-failure";

type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;
export type FailedDeliveryRefundResult = { ok: true; replayed: boolean } | { ok: false; message: string };

const NOT_REFUNDABLE = "This order can't be refunded here. Raise a ticket and we'll help.";

/**
 * After "Recipient unreachable" (owner's decision, 2026-12-07) nothing is cancelled for the Customer; they ask for the refund
 * themselves. That opens the same cancellation after dispatch a Manager approves in CREOMS (the delivery fee is kept, as the
 * reason is the Customer's). Needs the Customer's own dispatched Order whose latest failed delivery is unreachable and not rebooked.
 * The account the Customer gives is saved as their refund account, which the Manager sends the refund to by hand (2026-12-13).
 */
export async function requestFailedDeliveryRefund(
  db: Db, input: { orderId: number; customerId: string; customerName: string; destination?: RefundDestination },
): Promise<FailedDeliveryRefundResult> {
  return db.transaction(async tx => {
    const [order] = await tx.select({ id: orders.id, customerId: orders.customerId, status: orders.status }).from(orders)
      .where(eq(orders.id, input.orderId)).for("update");
    if (!order || order.customerId !== input.customerId) return { ok: false, message: "Order not found." } as const;
    const reason = failedDeliveryCancellationReason(LALAMOVE_FAILED_REASON);
    const [latest] = await tx.select({ reason: failedDeliveries.reason, rebookedAt: failedDeliveries.rebookedAt }).from(failedDeliveries)
      .where(eq(failedDeliveries.orderId, order.id)).orderBy(desc(failedDeliveries.createdAt)).limit(1);
    const refundable = order.status === "dispatched" && !!latest && isUnreachable(latest.reason) && !latest.rebookedAt;
    const [existing] = await tx.select({ actorType: orderCancellations.actorType, actorId: orderCancellations.actorId, reason: orderCancellations.reason })
      .from(orderCancellations).where(eq(orderCancellations.orderId, order.id));
    if (existing) {
      const mine = existing.actorType === "customer" && existing.actorId === input.customerId && existing.reason === reason;
      return mine ? { ok: true, replayed: true } as const : { ok: false, message: NOT_REFUNDABLE } as const;
    }
    if (!refundable) return { ok: false, message: NOT_REFUNDABLE } as const;
    if (input.destination) {
      const saved = { ...input.destination, confirmedAt: new Date() };
      await tx.insert(customerRefundDestinations).values({ customerId: input.customerId, ...saved })
        .onConflictDoUpdate({ target: customerRefundDestinations.customerId, set: saved });
    }
    const actor = { type: "customer" as const, id: input.customerId, name: input.customerName };
    const opened = await openFailedDeliveryCancellation(tx, { id: crypto.randomUUID(), orderId: order.id, reason: LALAMOVE_FAILED_REASON, actor });
    if (!opened) return { ok: true, replayed: true } as const;
    await queueAudit(tx, {
      action: "order.cancel_requested", outcome: "success", actor: customerActor({ id: input.customerId, fullName: input.customerName }),
      target: orderTarget(order.id), description: `${input.customerName} asked for a refund on Order #${order.id} after the delivery failed (recipient unreachable).`,
      idempotency_key: `order.refund_requested:${order.id}`,
    });
    return { ok: true, replayed: false } as const;
  });
}
