import { isCompletedOrReceived } from "./completion";
import { isPrepaid } from "./payment-methods";
import { paymentDeadlineOf } from "./payment-deadline";
import { returnWindowMs } from "@/lib/returns/return-window";
import type { Order } from "./orders";

/** The slice of an Order that decides how it is presented on the My orders page. */
export type OrderView = Pick<Order, "fulfillmentMethod" | "paymentMethod" | "status" | "deliveryFeeInCentavos" | "paymentProof"> &
  Partial<Pick<Order, "deliveredAt" | "collectedAt" | "refundWindowExtendedAt">> & { returnState?: ReturnState };

/**
 * Where the Order's Returns stand (owner's decision, 2026-12-09). Open: one waits for a decision or its refund
 * (requested, approved, goods received), which keeps the Order Delivered past the window. Closed: one reached its end
 * (declined, by a Manager or the Lot check; refunded; or an old replaced one), which completes the Order. Null: none, or
 * only Returns the Customer cancelled, so the Return window decides.
 */
export type ReturnState = "open" | "closed" | null;

const openReturnStatuses = ["requested", "approved", "goods received"];
const closedReturnStatuses = ["declined", "refunded", "replaced"];

export function returnStateOf(returns: readonly { status: string }[] | undefined): ReturnState {
  if (!returns?.length) return null;
  if (returns.some(({ status }) => openReturnStatuses.includes(status))) return "open";
  if (returns.some(({ status }) => closedReturnStatuses.includes(status))) return "closed";
  return null;
}

export type TrackerStep = { label: string; state: "done" | "current" | "upcoming" | "failed" };
export type OrderBadge = { text: string; tone: "lavender" | "neutral" | "warning" };

/**
 * Where an Order is in its journey, as the Customer and the shop both name it (owner's decision, 2026-12-06).
 * Worked out from the status, the payment method and an open failed delivery; never stored.
 */
export type OrderPhase = "to-pay" | "to-ship" | "to-receive" | "delivered" | "completed" | "failed" | "cancelled";
/** A chip on My orders: Ongoing (every phase still moving, a failed delivery aside), a phase, To rate (completed and not yet rated), Returns, or All. */
export type OrderTab = "ongoing" | OrderPhase | "to-rate" | "returns" | "all";

export const ORDER_PHASE_LABELS: Record<OrderPhase, string> = {
  "to-pay": "To pay",
  "to-ship": "To ship",
  "to-receive": "To receive",
  delivered: "Delivered",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
};

/** The chips on My orders, in order. */
export const ORDER_TABS: { id: OrderTab; label: string }[] = [
  { id: "ongoing", label: "Ongoing" },
  { id: "to-pay", label: "To pay" },
  { id: "to-ship", label: "To ship" },
  { id: "to-receive", label: "To receive" },
  { id: "delivered", label: "Delivered" },
  { id: "completed", label: "Completed" },
  { id: "to-rate", label: "To rate" },
  { id: "failed", label: "Failed" },
  { id: "cancelled", label: "Cancelled" },
  { id: "returns", label: "Refunds" },
  { id: "all", label: "All" },
];

/** The phases an Order is still moving through: Ongoing lists them all. A failed delivery lists only under Failed. */
export const ONGOING_PHASES: readonly OrderPhase[] = ["to-pay", "to-ship", "to-receive", "delivered"];

/**
 * To pay: not yet cleared to ship. A GCash, Maya or bank Order until it is paid; a Cash on Delivery Order until
 * Staff confirm it. To ship: paid, or Cash on Delivery confirmed, until the courier or the counter has it.
 * To receive: on the way or ready for pickup. Failed: on the way with a failed delivery not yet rebooked.
 * Delivered: delivered or collected while the Return window (24 h, 48 h once extended) is open, or while a Return is
 * still open. Completed: received, a Return that reached its end (declined, refunded, replaced), or the window closed;
 * an Order with no completion time on record reads as Completed. See `ReturnState`.
 */
export function orderPhaseOf(
  order: Pick<OrderView, "status" | "paymentMethod" | "deliveredAt" | "collectedAt" | "refundWindowExtendedAt" | "returnState">,
  failedOpen = false,
  now = Date.now(),
): OrderPhase {
  switch (order.status) {
    case "cancelled":
      return "cancelled";
    case "delivered":
    case "collected": {
      if (order.returnState === "open") return "delivered";
      if (order.returnState === "closed") return "completed";
      const completedAt = order.deliveredAt ?? order.collectedAt;
      if (!completedAt) return "completed";
      const windowMs = returnWindowMs * (order.refundWindowExtendedAt ? 2 : 1);
      return completedAt.getTime() + windowMs > now ? "delivered" : "completed";
    }
    case "received":
      return "completed";
    case "dispatched":
      return failedOpen ? "failed" : "to-receive";
    case "ready for pickup":
      return "to-receive";
    case "paid":
    case "preparing":
      return "to-ship";
    case "confirmed":
      return isPrepaid(order.paymentMethod) ? "to-pay" : "to-ship";
    case "placed":
    case "awaiting payment":
      return "to-pay";
  }
}

/** A completed Order the Customer has not rated yet: it sits under To rate as well as Completed. */
export function isToRate(order: Pick<OrderView, "status">, rated: boolean) {
  return isCompletedOrReceived(order.status) && !rated;
}

const stageByPhase: Record<Exclude<OrderPhase, "cancelled" | "failed">, number> = {
  "to-pay": 0,
  "to-ship": 1,
  "to-receive": 2,
  delivered: 3,
  completed: 3,
};

/** The four stops of an Order's journey, or null when a cancelled Order has no journey to show. */
export function orderTrackerSteps(order: OrderView, failedOpen = false): TrackerStep[] | null {
  const phase = orderPhaseOf(order, failedOpen);
  if (phase === "cancelled") return null;
  // A failed delivery: the rider got as far as To receive, and the last stop reads Failed instead of Completed.
  if (phase === "failed") {
    return ["To pay", "To ship", "To receive", "Failed"].map((label, index) => ({ label, state: index < 3 ? "done" : "failed" }));
  }
  // The last stop reads Delivered while the Order is in the Delivered phase (window or a Return still open).
  const labels = ["To pay", "To ship", order.fulfillmentMethod === "pickup" ? "Ready for pickup" : "To receive", phase === "delivered" ? "Delivered" : "Completed"];
  const stage = stageByPhase[phase];
  return labels.map((label, index) => ({
    label,
    state: phase === "completed" || phase === "delivered" || index < stage ? "done" : index === stage ? "current" : "upcoming",
  }));
}

/** A GCash, Maya or bank Order is waiting for the Customer to pay online once the shop confirmed it (older Orders may carry a proof sent before online payment). */
export function needsPayment(order: OrderView) {
  return isPrepaid(order.paymentMethod) && order.status === "confirmed" && order.paymentProof === null && !awaitingDeliveryFee(order);
}

/** A Delivery Order whose fee staff have not quoted yet. */
export function awaitingDeliveryFee(order: OrderView) {
  return order.fulfillmentMethod === "delivery"
    && order.deliveryFeeInCentavos === null
    && order.status !== "cancelled"
    && !isCompletedOrReceived(order.status);
}

const phaseTone: Record<OrderPhase, OrderBadge["tone"]> = {
  "to-pay": "lavender",
  "to-ship": "lavender",
  "to-receive": "lavender",
  delivered: "lavender",
  completed: "lavender",
  failed: "warning",
  cancelled: "neutral",
};

/** The phase, then what the Customer still has to know or do. */
export function orderBadges(order: OrderView, failedOpen = false): OrderBadge[] {
  const phase = orderPhaseOf(order, failedOpen);
  const badges: OrderBadge[] = [{ text: ORDER_PHASE_LABELS[phase], tone: phaseTone[phase] }];
  // A Cash on Delivery Order waits in To pay for the shop to confirm it; the Customer pays the rider or at the counter.
  if (phase === "to-pay" && !isPrepaid(order.paymentMethod)) badges.push({ text: order.fulfillmentMethod === "pickup" ? "Pay at pickup" : "Pay on delivery", tone: "neutral" });
  if (needsPayment(order)) badges.push({ text: "Payment needed", tone: "warning" });
  if (awaitingDeliveryFee(order)) badges.push({ text: "Delivery fee pending", tone: "warning" });
  return badges;
}

const placedAt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Manila",
});

/** "Oct 16, 2026 · 2:14 PM", always in the shop's time zone. */
export function formatPlacedAt(date: Date) {
  const parts = Object.fromEntries(placedAt.formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.month} ${parts.day}, ${parts.year} · ${parts.hour}:${parts.minute} ${parts.dayPeriod}`;
}

/** The deadline saved when Staff confirmed the Order; for one not yet confirmed, the default window from now is a preview only. */
export function paymentDeadline(order: Pick<Order, "createdAt" | "confirmedAt" | "paymentDeadlineAt">) {
  return paymentDeadlineOf(order) ?? new Date(order.createdAt.getTime() + 24 * 60 * 60 * 1000);
}

/** Subtotal plus the delivery fee once staff have quoted it. */
export function orderTotalInCentavos(order: Pick<Order, "subtotalInCentavos" | "deliveryFeeInCentavos">) {
  return order.subtotalInCentavos + (order.deliveryFeeInCentavos ?? 0);
}

/** What the Customer pays: the saved total once the amounts are final, otherwise subtotal plus the delivery fee. */
export function orderAmountPaidInCentavos(order: Pick<Order, "subtotalInCentavos" | "deliveryFeeInCentavos" | "totalInCentavos">) {
  return order.totalInCentavos ?? order.subtotalInCentavos + (order.deliveryFeeInCentavos ?? 0);
}

/** Xendit's channel code as a Customer reads it. */
export function paymentChannelLabel(channel: string | null | undefined): string {
  if (!channel) return "Online payment";
  const known: Record<string, string> = { GCASH: "GCash", PAYMAYA: "Maya", MAYA: "Maya", GRABPAY: "GrabPay", SHOPEEPAY: "ShopeePay", CREDIT_CARD: "Card" };
  return known[channel.toUpperCase()] ?? channel.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}
