import { isCompletedOrReceived } from "./completion";
import { isPrepaid } from "./payment-methods";
import { paymentDeadlineOf } from "./payment-deadline";
import type { Order, OrderStatus } from "./orders";

/** The slice of an Order that decides how it is presented on the My orders page. */
export type OrderView = Pick<Order, "fulfillmentMethod" | "paymentMethod" | "status" | "deliveryFeeInCentavos" | "paymentProof" | "paymentProofRejection" | "paymentUnderManagerReview">;

export type TrackerStep = { label: string; state: "done" | "current" | "upcoming" };
export type OrderFilter = "to-pay" | "processing" | "on-the-way" | "completed" | "cancelled";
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

/** A GCash Order is waiting on the Customer once staff confirmed it and no proof has been sent. */
export function needsPayment(order: OrderView) {
  return isPrepaid(order.paymentMethod) && order.status === "confirmed" && order.paymentProof === null && !awaitingDeliveryFee(order);
}

/** The Customer's proof was turned down and the Order is waiting for another. */
export function needsNewProof(order: OrderView) {
  return isPrepaid(order.paymentMethod) && order.status === "awaiting payment" && Boolean(order.paymentProofRejection) && !underManagerReview(order);
}

/** The third proof was rejected: no resubmit, a Manager decides. */
export function underManagerReview(order: Pick<Order, "paymentUnderManagerReview" | "status">) {
  return order.status === "awaiting payment" && order.paymentUnderManagerReview === true;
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
  if (order.status === "dispatched" || order.status === "ready for pickup") return "on-the-way";
  return needsPayment(order) || needsNewProof(order) ? "to-pay" : "processing";
}

function capitalise(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function orderBadges(order: OrderView): OrderBadge[] {
  const badges: OrderBadge[] = [
    { text: order.status === "placed" && isPrepaid(order.paymentMethod) ? "Pending Confirmation" : (order.status === "collected" ? "Picked up" : capitalise(order.status)), tone: order.status === "placed" || order.status === "cancelled" ? "neutral" : "lavender" },
  ];
  if (order.status === "awaiting payment" && order.paymentProof && !order.paymentProofRejection) badges[0] = { text: "Pending Verification", tone: "lavender" };
  if (needsPayment(order)) badges.push({ text: "Payment needed", tone: "warning" });
  if (underManagerReview(order)) badges.push({ text: "Under Manager review", tone: "warning" });
  if (needsNewProof(order)) badges.push({ text: "New proof needed", tone: "warning" });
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

/** What the Customer pays: the saved total once the amounts are final, the Senior/PWD discount included. */
export function orderAmountPaidInCentavos(order: Pick<Order, "subtotalInCentavos" | "deliveryFeeInCentavos" | "approvedDiscountInCentavos" | "totalInCentavos">) {
  return order.totalInCentavos ?? order.subtotalInCentavos - (order.approvedDiscountInCentavos ?? 0) + (order.deliveryFeeInCentavos ?? 0);
}

/** Xendit's channel code as a Customer reads it. */
export function paymentChannelLabel(channel: string | null | undefined): string {
  if (!channel) return "Online payment";
  const known: Record<string, string> = { GCASH: "GCash", PAYMAYA: "Maya", MAYA: "Maya", GRABPAY: "GrabPay", SHOPEEPAY: "ShopeePay", CREDIT_CARD: "Card" };
  return known[channel.toUpperCase()] ?? channel.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}
