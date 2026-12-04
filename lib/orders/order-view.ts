import { isCompletedOrReceived } from "./completion";
import { isPrepaid } from "./payment-methods";
import { paymentDeadlineOf } from "./payment-deadline";
import type { Order, OrderStatus } from "./orders";

/** The slice of an Order that decides how it is presented on the My orders page. */
export type OrderView = Pick<Order, "fulfillmentMethod" | "paymentMethod" | "status" | "deliveryFeeInCentavos" | "paymentProof">;

export type TrackerStep = { label: string; state: "done" | "current" | "upcoming" };
/** The three groups the Customer filters their Orders and Deliveries by. */
export type OrderFilter = "ongoing" | "completed" | "cancelled";

/** The status chips on My orders and Delivery, in order; Ongoing is selected first. */
export const ORDER_FILTERS: { id: OrderFilter | "all"; label: string }[] = [
  { id: "ongoing", label: "Ongoing" },
  { id: "completed", label: "Completed" },
  { id: "cancelled", label: "Cancelled" },
  { id: "all", label: "All" },
];
export type OrderBadge = { text: string; tone: "lavender" | "neutral" | "warning" };

const stageByStatus: Record<Exclude<OrderStatus, "cancelled">, number> = {
  placed: 0,
  confirmed: 1,
  "awaiting payment": 1,
  paid: 1,
  preparing: 2,
  dispatched: 3,
  "ready for pickup": 3,
  delivered: 4,
  collected: 4,
  received: 4,
};

/** The five stops of an Order's journey, or null when a cancelled Order has no journey to show. */
export function orderTrackerSteps(order: OrderView): TrackerStep[] | null {
  if (order.status === "cancelled") return null;
  const labels = [
    "Placed",
    "Confirmed",
    "Preparing",
    order.fulfillmentMethod === "pickup" ? "Ready for pickup" : "Out for delivery",
    "Completed",
  ];
  const stage = stageByStatus[order.status];
  return labels.map((label, index) => ({
    label,
    state: isCompletedOrReceived(order.status) || index < stage ? "done" : index === stage ? "current" : "upcoming",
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

export function orderFilterOf(order: OrderView): OrderFilter {
  if (order.status === "cancelled") return "cancelled";
  if (isCompletedOrReceived(order.status)) return "completed";
  return "ongoing";
}

function capitalise(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function orderBadges(order: OrderView): OrderBadge[] {
  const badges: OrderBadge[] = [
    { text: order.status === "placed" && isPrepaid(order.paymentMethod) ? "Pending Confirmation" : (order.status === "collected" ? "Picked up" : capitalise(order.status)), tone: order.status === "placed" || order.status === "cancelled" ? "neutral" : "lavender" },
  ];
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
