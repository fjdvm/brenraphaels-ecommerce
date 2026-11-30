import { and, eq, inArray, sql } from "drizzle-orm";

import { orders, orderXenditInvoices, type RefundSource } from "@/lib/db/schema";
import { amountDue } from "@/lib/orders/online-payment";

import { issueRefund, type RefundDeps } from "./issue-refund";
import { createRefundStore, type Refund } from "./store";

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
  if (amount === undefined) {
    const [invoice] = await deps.db.select().from(orderXenditInvoices)
      .where(and(eq(orderXenditInvoices.orderId, order.id), inArray(orderXenditInvoices.status, ["PAID", "SETTLED"])))
      .orderBy(sql`${orderXenditInvoices.paidAt} desc nulls last`).limit(1);
    const paid = invoice ? invoice.paidAmountInCentavos ?? invoice.amountInCentavos : amountDue(order);
    amount = paid - (await createRefundStore(deps.db).committedForOrder(order.id));
  }
  if (amount <= 0) {
    // Already refunded in full: a repeat returns the earlier refund for this source, if any.
    return createRefundStore(deps.db).bySource(source, sourceId);
  }
  return issueRefund(deps, { orderId: order.id, source, sourceId, amountInCentavos: amount, approvedByName: input.approvedByName, reason: "CANCELLATION" });
}
