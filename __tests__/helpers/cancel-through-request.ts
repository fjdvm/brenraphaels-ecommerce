import { type OrderStore } from "@/lib/orders/orders";

type Store = Pick<OrderStore, "cancelByCustomer" | "advance">;

/**
 * The Customer's Cancel, carried through: in To pay it cancels at once; in To ship it is a request a Manager approves.
 * Either way the Order ends up cancelled with the Customer's reason.
 */
export async function cancelThroughRequest(store: Store, customerId: string, orderId: number, reason: string) {
  const outcome = await store.cancelByCustomer(customerId, orderId, reason);
  if (outcome.outcome === "cancelled") return outcome.order;
  return store.advance(orderId, { status: "cancelled", cancelReason: reason.trim(), cancelRequestId: outcome.requestId, staffId: "staff-1", staffName: "Staff One" });
}
