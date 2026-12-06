import { orderPhaseOf, type OrderView } from "./order-view";

/**
 * What a Customer's Cancel does, by the Order's phase (owner's decision, 2026-12-06). Client-safe.
 * - To pay: nothing has been paid, so the Order is cancelled at once.
 * - To ship: a cancel request that only a Manager approves (and a paid Order is refunded through Xendit).
 * - To receive onward: the Customer cannot cancel; a problem after dispatch is a Return.
 */
export type CustomerCancelMode = "instant" | "request";

export function customerCancelMode(order: Pick<OrderView, "status" | "paymentMethod">): CustomerCancelMode | null {
  const phase = orderPhaseOf(order);
  if (phase === "to-pay") return "instant";
  if (phase === "to-ship") return "request";
  return null;
}
