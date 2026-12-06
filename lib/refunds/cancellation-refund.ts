import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";

import { failedDeliveries, orders, orderXenditInvoices, type RefundSource } from "@/lib/db/schema";
import { LALAMOVE_FAILED_REASON } from "@/lib/orders/lalamove-failure";
import { amountDue } from "@/lib/orders/online-payment";

import { issueRefund, type RefundDeps } from "./issue-refund";
import { createRefundStore, type Refund } from "./store";

/**
 * Failed-delivery reasons the Customer caused (owner's decision, 2026-12-06). Cancelling after one keeps the delivery fee,
 * because the rider's trip was paid for; any other reason refunds in full. CREOMS keeps the same list in
 * `features/orders/delivery-fee-kept.ts` to show the amount before a Manager settles.
 */
export const CUSTOMER_FAULT_REASONS: readonly string[] = ["Customer not home", "Wrong or incomplete address", "Refused the item", LALAMOVE_FAILED_REASON];

/** The delivery fee the shop keeps for this failed-delivery reason; 0 when the Customer did not cause it. */
export function keptDeliveryFee(input: { reason: string | null; deliveryFeeInCentavos: number | null }): number {
  return input.reason !== null && CUSTOMER_FAULT_REASONS.includes(input.reason) ? input.deliveryFeeInCentavos ?? 0 : 0;
}

/**
 * The refund for a paid Order (or some of its items) that a person cancelled. The person who approved the cancellation
 * is named on it. Null when the Order was never paid, or nothing is left to refund. Calling it again returns the same refund.
 */
export async function refundCancelledOrder(deps: RefundDeps, input: {
  orderId: number;
  approvedByName: string;
  source?: Extract<RefundSource, "cancellation" | "dispatched-cancellation">;
  /** The dispatched cancellation's id; the Order's own cancellation uses the Order. */
  sourceId?: string;
  items?: { lineIds: number[]; amountInCentavos: number };
}): Promise<Refund | null> {
  const [order] = await deps.db.select().from(orders).where(eq(orders.id, input.orderId));
  if (!order?.paidAt) return null;
  const sourceId = input.sourceId
    ?? (input.items ? `order-${order.id}-items-${[...input.items.lineIds].sort((a, b) => a - b).join("-")}` : `order-${order.id}`);
  const source = input.source ?? "cancellation";

  let amount = input.items?.amountInCentavos;
  let deliveryFeeKept: { amountInCentavos: number; reason: string } | undefined;
  if (amount === undefined) {
    const [invoice] = await deps.db.select().from(orderXenditInvoices)
      .where(and(eq(orderXenditInvoices.orderId, order.id), inArray(orderXenditInvoices.status, ["PAID", "SETTLED"])))
      .orderBy(sql`${orderXenditInvoices.paidAt} desc nulls last`).limit(1);
    const paid = invoice ? invoice.paidAmountInCentavos ?? invoice.amountInCentavos : amountDue(order);
    amount = paid - (await createRefundStore(deps.db).committedForOrder(order.id));
    if (source === "dispatched-cancellation") {
      // The open failed delivery that led to the cancellation decides whether the delivery fee is kept.
      const [failed] = await deps.db.select({ reason: failedDeliveries.reason }).from(failedDeliveries)
        .where(and(eq(failedDeliveries.orderId, order.id), isNull(failedDeliveries.rebookedAt)))
        .orderBy(desc(failedDeliveries.createdAt)).limit(1);
      const kept = keptDeliveryFee({ reason: failed?.reason ?? null, deliveryFeeInCentavos: order.deliveryFeeInCentavos });
      amount -= kept;
      if (kept > 0) deliveryFeeKept = { amountInCentavos: kept, reason: failed!.reason };
    }
  }
  if (amount <= 0) {
    // Already refunded in full: a repeat returns the earlier refund for this source, if any.
    return createRefundStore(deps.db).bySource(source, sourceId);
  }
  return issueRefund(deps, { orderId: order.id, source, sourceId, amountInCentavos: amount, approvedByName: input.approvedByName, reason: "CANCELLATION", deliveryFeeKept });
}
