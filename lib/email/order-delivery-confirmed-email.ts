import { formatPeso } from "../catalog/currency";
import { formatAddressLine } from "../address/format";
import type { Order } from "../orders/orders";
import { createBrevoTransport } from "./brevo-transport";
import { stableMessageId } from "./stable-message-id";
import { emailPanel, emailParagraph, emailRows, escapeHtml, renderEmailLayout } from "./layout";
import { deliveryFeeText, viewOrderUrl } from "./order-pickup-confirmed-email";

/** The amount to pay the rider: the confirmed total, or subtotal less discount plus the Delivery fee before one is saved. */
export function totalPayableUponDelivery(order: Order) {
  return order.totalInCentavos ?? order.subtotalInCentavos - (order.approvedDiscountInCentavos ?? 0) + (order.deliveryFeeInCentavos ?? 0);
}

/** Builds the subject, HTML and plain text of the COD + Delivery confirmation, so tests can render it without sending. */
export function renderDeliveryConfirmedEmail(order: Order, orderUrl: string) {
  const discount = order.approvedDiscountInCentavos ?? 0;
  const fee = order.deliveryFeeInCentavos ?? 0;
  const feeText = deliveryFeeText(fee);
  const total = totalPayableUponDelivery(order);
  const address = order.deliveryAddress ? formatAddressLine(order.deliveryAddress) : null;
  const items = order.lines.map((l) => ({ name: `${l.productName} — ${l.sizeLabel} × ${l.quantity}`, amount: formatPeso(l.priceInCentavos * l.quantity) }));

  const addressBlock = address ? emailPanel("Delivery address", [escapeHtml(address)]) : "";

  const html = renderEmailLayout({
    preheader: `Order #${order.id} is confirmed. Pay ${formatPeso(total)} in cash when it arrives.`,
    eyebrow: `Order #${order.id}`,
    headline: "Your Delivery Order is confirmed",
    subtitle: `Pay ${formatPeso(total)} in cash to the rider when it arrives.`,
    content: [
      emailParagraph("Thank you for ordering from Bren Raphael's. Pay in cash to the rider when your order arrives."),
      emailRows(items.map((i) => ({ label: i.name, value: i.amount }))),
      emailRows([
        { label: "Subtotal", value: formatPeso(order.subtotalInCentavos) },
        ...(discount > 0 ? [{ label: "Senior/PWD discount", value: `-${formatPeso(discount)}` }] : []),
        { label: "Delivery fee", value: feeText },
        { label: "Total payable upon delivery", value: formatPeso(total), strong: true },
      ]),
      addressBlock,
    ].join("\n"),
    button: { label: "View Order", href: orderUrl },
  });

  const text = [
    `Your Delivery Order #${order.id} is confirmed.`,
    "Pay in cash to the rider when your order arrives.",
    "",
    "Your items:",
    ...items.map((i) => `${i.name}: ${i.amount}`),
    "",
    `Subtotal: ${formatPeso(order.subtotalInCentavos)}`,
    ...(discount > 0 ? [`Senior/PWD discount: -${formatPeso(discount)}`] : []),
    `Delivery fee: ${feeText}`,
    `Total payable upon delivery: ${formatPeso(total)}`,
    ...(address ? ["", `Delivery address: ${address}`] : []),
    "",
    `View Order: ${orderUrl}`,
  ].join("\n");

  return { subject: `Order #${order.id} confirmed`, html, text };
}

/** Sends the Customer the confirmation of a Cash on Delivery Delivery Order once its fee is confirmed. */
export async function sendOrderDeliveryConfirmedEmail(recipient: string, order: Order, email?: { id: string }) {
  const { transport, sender } = createBrevoTransport();
  const message = renderDeliveryConfirmedEmail(order, viewOrderUrl(order.id));
  const info = await transport.sendMail({ from: sender, to: recipient, ...message, ...stableMessageId(sender, email) });
  return typeof info?.messageId === "string" ? { messageId: info.messageId } : {};
}
