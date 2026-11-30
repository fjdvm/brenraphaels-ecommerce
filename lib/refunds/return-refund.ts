import { and, eq, inArray, ne, sql } from "drizzle-orm";

import { orderReturnItems, orderReturns, orders } from "@/lib/db/schema";
import { checkRefund } from "@/lib/returns/refund-rules";

import { issueRefund, RefundRefused, type RefundDeps } from "./issue-refund";
import type { Refund } from "./store";

/**
 * A Manager decided a Return is refunded: the money goes back through Xendit for its items (and the Delivery fee when the
 * Manager asked for it with a reason). The Return stays as it is until Xendit confirms; then it becomes Refunded.
 * The refund's source id is the Return's id, so asking again returns the same refund.
 */
export async function issueReturnRefund(deps: RefundDeps, returnId: number, input: { staffId: string; staffName: string; deliveryFeeReason?: string }): Promise<Refund> {
  const [current] = await deps.db.select().from(orderReturns).where(eq(orderReturns.id, returnId));
  if (!current) throw new RefundRefused("Return not found.", 404);
  const waiting = current.finalResolution === "refund"
    && ((current.status === "approved" && current.goodsRequired === false) || current.status === "goods received");
  if (!waiting) throw new RefundRefused("This Return is not waiting for a refund.");

  const [order] = await deps.db.select().from(orders).where(eq(orders.id, current.orderId));
  const others = await deps.db.select({ amount: orderReturns.amountInCentavos, fee: orderReturns.refundDeliveryFeeInCentavos })
    .from(orderReturns).where(and(eq(orderReturns.orderId, current.orderId), ne(orderReturns.id, returnId), inArray(orderReturns.status, ["refunded"])));
  const checked = checkRefund({ order, reason: current.reason, itemsInCentavos: current.amountInCentavos,
    prior: others.map((other) => ({ itemsInCentavos: other.amount, deliveryFeeInCentavos: other.fee ?? 0 })), deliveryFeeReason: input.deliveryFeeReason });
  if (!checked.ok) throw new RefundRefused(checked.error);
  // Items only, as the refund record reads it: an older Return may carry the Delivery fee inside its amount.
  const [lines] = await deps.db.select({ gross: sql<string>`coalesce(sum(${orderReturnItems.quantity}::bigint * ${orderReturnItems.priceInCentavos}), 0)::text` })
    .from(orderReturnItems).where(eq(orderReturnItems.returnId, returnId));
  const items = Number(lines.gross) > 0 ? Math.min(current.amountInCentavos, Number(lines.gross)) : current.amountInCentavos;
  if (checked.deliveryFeeInCentavos > 0) {
    await deps.db.update(orderReturns).set({ refundDeliveryFeeInCentavos: checked.deliveryFeeInCentavos, refundDeliveryFeeReason: input.deliveryFeeReason })
      .where(eq(orderReturns.id, returnId));
  }
  return issueRefund(deps, { orderId: current.orderId, source: "return", sourceId: String(returnId), amountInCentavos: items + checked.deliveryFeeInCentavos,
    approvedByName: input.staffName, reason: "REQUESTED_BY_CUSTOMER" });
}
