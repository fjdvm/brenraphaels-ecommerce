import { formatPeso } from "../catalog/currency";
import { formatPlacedAt, orderAmountPaidInCentavos, paymentChannelLabel } from "../orders/order-view";
import type { Order } from "../orders/orders";
import { createBrevoTransport } from "./brevo-transport";
import { emailNote as note, emailParagraph, emailRows, emailStrong, renderEmailLayout } from "./layout";
import { viewOrderUrl } from "./order-pickup-confirmed-email";
import { stableMessageId } from "./stable-message-id";

/** Email kinds the payment lifecycle owns. Each has one stable id per event occurrence (see `stableEmailId`). */
export const PAYMENT_EMAIL_KINDS = ["payment-verified", "payment-receipt", "payment-expired"] as const;
export type PaymentEmailKind = (typeof PAYMENT_EMAIL_KINDS)[number];

/** Payment verified: Staff marked the Order paid. */
export function renderPaymentVerifiedEmail(order: Order, orderUrl: string) {
  const total = formatPeso(orderAmountPaidInCentavos(order));
  const line = `We verified your payment for Order #${order.id}. We're preparing it now.`;
  const html = renderEmailLayout({
    preheader: line,
    eyebrow: `Order #${order.id}`,
    headline: "Payment verified",
    subtitle: "We're preparing your order now.",
    content: [emailParagraph(line), note(`Total paid: ${emailStrong(total)}`)].join("\n"),
    button: { label: "View Order", href: orderUrl },
  });
  return { subject: `Order #${order.id} payment verified`, html, text: [line, "", `Total paid: ${total}`, "", `View Order: ${orderUrl}`].join("\n") };
}

/** The receipt rows, shared by the email and the receipt page so both always show the same figures. */
export function receiptRows(order: Order) {
  const items = order.lines.map((line) => ({ label: `${line.productName} — ${line.sizeLabel} × ${line.quantity}`, value: formatPeso(line.priceInCentavos * line.quantity) }));
  const discount = order.approvedDiscountInCentavos ?? 0;
  const fee = order.deliveryFeeInCentavos ?? 0;
  const totals = [
    { label: "Subtotal", value: formatPeso(order.subtotalInCentavos) },
    ...(discount > 0 ? [{ label: "Senior/PWD discount", value: `−${formatPeso(discount)}` }] : []),
    { label: "Delivery fee", value: fee === 0 && order.freeDelivery ? "Free" : formatPeso(fee) },
    { label: "Total paid", value: formatPeso(order.onlinePayment?.amountInCentavos ?? orderAmountPaidInCentavos(order)), strong: true },
  ];
  const paidAt = order.onlinePayment?.paidAt ?? order.paidAt;
  const details = [
    { label: "Paid with", value: `${paymentChannelLabel(order.onlinePayment?.channel)} via Xendit` },
    ...(paidAt ? [{ label: "Paid on", value: `${formatPlacedAt(paidAt)} (PH time)` }] : []),
    ...(order.onlinePayment ? [{ label: "Xendit reference", value: order.onlinePayment.invoiceId }] : []),
  ];
  return { items, totals, details };
}

/** The receipt Xendit's payment earns: what was bought, every amount, and how and when it was paid. */
export function renderPaymentReceiptEmail(order: Order, orderUrl: string) {
  const { items, totals, details } = receiptRows(order);
  const line = `Thank you! We received your payment for Order #${order.id}. The shop is preparing it now.`;
  const html = renderEmailLayout({
    preheader: line,
    eyebrow: `Receipt · Order #${order.id}`,
    headline: "Payment received",
    subtitle: "Here is your receipt.",
    content: [emailParagraph(line), emailRows(items), emailRows(totals), emailRows(details)].join("\n"),
    button: { label: "View Order", href: orderUrl },
  });
  const rowText = (rows: { label: string; value: string }[]) => rows.map((row) => `${row.label}: ${row.value}`);
  return {
    subject: `Receipt for Order #${order.id}`,
    html,
    text: [line, "", ...rowText(items), "", ...rowText(totals), "", ...rowText(details), "", `View Order: ${orderUrl}`].join("\n"),
  };
}

/** The payment window ran out: the Order is cancelled and the stock released. */
export function renderPaymentExpiredEmail(order: Order, orderUrl: string) {
  const line = `Order #${order.id} was cancelled because the payment window expired.`;
  const html = renderEmailLayout({
    preheader: line,
    eyebrow: `Order #${order.id}`,
    headline: "Your order was cancelled",
    subtitle: "The payment window expired.",
    content: [emailParagraph("Your order was cancelled because the payment window expired."), note("Its reserved items were released. You can place a new order any time.")].join("\n"),
    button: { label: "View Order", href: orderUrl },
  });
  return { subject: `Order #${order.id} cancelled`, html, text: ["Your order was cancelled because the payment window expired.", "", "Its reserved items were released. You can place a new order any time.", "", `View Order: ${orderUrl}`].join("\n") };
}

type Rendered = { subject: string; html: string; text: string };

/** Renders the email of `kind` for this Order; the one place that decides each kind's content. */
export function renderPaymentEmail(kind: PaymentEmailKind, order: Order): Rendered {
  const url = viewOrderUrl(order.id);
  if (kind === "payment-verified") return renderPaymentVerifiedEmail(order, url);
  if (kind === "payment-receipt") return renderPaymentReceiptEmail(order, url);
  return renderPaymentExpiredEmail(order, url);
}

/** Sends one payment email under its stable id and hands back Notification's accepted message id. */
export async function sendPaymentEmail(kind: PaymentEmailKind, recipient: string, order: Order, email?: { id: string }) {
  const { transport, sender } = createBrevoTransport();
  const message = renderPaymentEmail(kind, order);
  const info = await transport.sendMail({ from: sender, to: recipient, ...message, ...stableMessageId(sender, email) });
  return typeof info?.messageId === "string" ? { messageId: info.messageId } : {};
}
