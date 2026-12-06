import { orderPhaseOf, type OrderView } from "./order-view";

/**
 * What a Customer's Cancel does, by the Order's phase (owner's decisions, 2026-12-06 and 2026-12-07). Client-safe.
 * - To pay: nothing has been paid, so the Order is cancelled at once.
 * - To ship, until packing starts: a cancel request that only a Manager approves (and a paid Order is refunded through Xendit).
 * - To ship, once packing has started (`preparing`, or Staff began packing): the window is closed. The Customer sees
 *   "Packing has started. Contact us", which opens a Ticket about the Order.
 * - To receive onward: the Customer cannot cancel; a problem after dispatch is a Return.
 */
export type CustomerCancelMode = "instant" | "request" | "contact";

/** Why a request is refused once packing has started; the Customer is pointed to a Ticket instead. */
export const PACKING_STARTED = "Packing has started, so this order can no longer be cancelled here. Contact us and we'll help.";

/** The new-Ticket page, about this Order. */
export const contactUsHref = (orderId: number) => `/support/new?order=${orderId}`;

export function customerCancelMode(order: Pick<OrderView, "status" | "paymentMethod"> & { packingStartedAt?: Date | null }): CustomerCancelMode | null {
  const phase = orderPhaseOf(order);
  if (phase === "to-pay") return "instant";
  if (phase === "to-ship") return order.status === "preparing" || order.packingStartedAt ? "contact" : "request";
  return null;
}
