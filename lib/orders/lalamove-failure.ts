import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { orderCancellations } from "../db/schema";

/**
 * Lalamove's "unable to deliver" (owner's decision, 2026-12-06). The reason is the Customer's fault, so cancelling after it
 * keeps the delivery fee (`CUSTOMER_FAULT_REASONS`); CREOMS keeps the same words.
 */
export const LALAMOVE_FAILED_REASON = "Recipient unreachable";

/** "No rider found" is the one failure that is booked again instead of cancelled (owner's decision, 2026-12-07). */
export const NO_RIDER_REASON = "No rider found";

/**
 * What the Customer is told after a failed delivery (owner's decision, 2026-12-07): there is no redelivery, the Order is
 * cancelled and refunded once a Manager approves, and they can order again.
 */
export const LALAMOVE_FAILED_MESSAGE =
  "The rider couldn't reach you at the delivery address, so your order is coming back to us. We'll cancel it and refund your payment once a manager approves, and we'll email you when it's done. You're welcome to order again anytime.";

/** The next step a failed delivery takes: only "No rider found" is rebooked; every other failure is cancelled with a refund. */
export function nextStepFor(reason: string): "rebook" | "request-cancellation" {
  return reason === NO_RIDER_REASON ? "rebook" : "request-cancellation";
}

/** The cancellation's reason, as the Customer and the Manager read it. */
export const failedDeliveryCancellationReason = (reason: string) => `The delivery failed: ${reason}.`;

/**
 * A failed delivery goes straight to Approvals (owner's decision, 2026-12-07): it opens the Order's cancellation with refund,
 * waiting for a Manager, in the same transaction that records the failure. An Order has at most one cancellation, so a replayed
 * report (a Lalamove webhook sent twice) never opens a second. The refund keeps the delivery fee for a Customer-caused reason
 * and is in full otherwise (`keptDeliveryFee`, applied when the refund is issued). Returns true when this call opened it.
 */
export async function openFailedDeliveryCancellation(tx: PgDatabase<PgQueryResultHKT, Record<string, unknown>>, input: {
  id: string; orderId: number; reason: string; actor: { type: "staff" | "courier"; id: string; name: string };
}): Promise<boolean> {
  const opened = await tx.insert(orderCancellations).values({
    id: input.id, orderId: input.orderId, reason: failedDeliveryCancellationReason(input.reason),
    actorType: input.actor.type, actorId: input.actor.id, actorName: input.actor.name,
  }).onConflictDoNothing().returning({ id: orderCancellations.id });
  return opened.length > 0;
}
