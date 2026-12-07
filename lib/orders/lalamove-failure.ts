import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { orderCancellations } from "../db/schema";

/**
 * Lalamove's "unable to deliver" (owner's decision, 2026-12-06). The reason is the Customer's fault, so cancelling after it
 * keeps the delivery fee (`CUSTOMER_FAULT_REASONS`); CREOMS keeps the same words.
 */
export const LALAMOVE_FAILED_REASON = "Recipient unreachable";

/**
 * What the Customer is told when the rider could not reach them (owner's decision, 2026-12-07): nothing is refunded or
 * cancelled for them. They open the Order to request a refund or raise a ticket.
 */
export const LALAMOVE_FAILED_MESSAGE =
  "The rider couldn't reach you at the delivery address, so your order is coming back to us. Your payment is safe and nothing has been refunded yet. Open your order to request a refund or raise a ticket.";

/**
 * "Recipient unreachable" opens no cancellation (owner's decision, 2026-12-07): the payment stays, the Order stays dispatched
 * under Failed, and the Customer requests the refund themselves. Every other reason opens it at once.
 */
export const isUnreachable = (reason: string) => reason === LALAMOVE_FAILED_REASON;

/** The cancellation's reason, as the Customer and the Manager read it. */
export const failedDeliveryCancellationReason = (reason: string) => `The delivery failed: ${reason}.`;

/**
 * A failed delivery for any reason except "Recipient unreachable" ({@link isUnreachable}) goes straight to Approvals (owner's decision, 2026-12-07): it opens the Order's cancellation with refund,
 * waiting for a Manager, in the same transaction that records the failure. An Order has at most one cancellation, so a replayed
 * report (a Lalamove webhook sent twice) never opens a second. The refund keeps the delivery fee for a Customer-caused reason
 * and is in full otherwise (`keptDeliveryFee`, applied when the refund is issued). Returns true when this call opened it.
 */
export async function openFailedDeliveryCancellation(tx: PgDatabase<PgQueryResultHKT, Record<string, unknown>>, input: {
  id: string; orderId: number; reason: string; actor: { type: "staff" | "courier" | "customer"; id: string; name: string };
}): Promise<boolean> {
  const opened = await tx.insert(orderCancellations).values({
    id: input.id, orderId: input.orderId, reason: failedDeliveryCancellationReason(input.reason),
    actorType: input.actor.type, actorId: input.actor.id, actorName: input.actor.name,
  }).onConflictDoNothing().returning({ id: orderCancellations.id });
  return opened.length > 0;
}
