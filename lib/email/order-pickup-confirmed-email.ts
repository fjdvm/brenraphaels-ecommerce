import { formatPeso } from "../catalog/currency";
import type { Order } from "../orders/orders";
import { loadPickupInstructions, pickupInstructionLines, type PickupInstructions, pickupReminder } from "../pickup/instructions";
import { formatPlacedAt, paymentDeadline } from "../orders/order-view";
import { createBrevoTransport, requiredEnvironment } from "./brevo-transport";
import { stableMessageId } from "./stable-message-id";
import { EMAIL_TOKENS as t, emailPanel, emailParagraph, emailRows, emailStrong, escapeHtml, renderEmailLayout } from "./layout";

/** The Customer's own Order page, where the View Order button lands. */
/** The Orders page with the cancel dialog open; the Customer signs in first if they are signed out. */
export function cancelOrderUrl(orderId: number) {
  return `${requiredEnvironment("NEXT_PUBLIC_SITE_URL")}/profile/orders?order=${orderId}&action=cancel`;
}

/** The Orders page with this Order open on its payment form. */
export function payOrderUrl(orderId: number) {
  return `${requiredEnvironment("NEXT_PUBLIC_SITE_URL")}/profile/orders?order=${orderId}&action=pay`;
}

export function viewOrderUrl(orderId: number) {
  return `${requiredEnvironment("NEXT_PUBLIC_SITE_URL")}/profile/orders?order=${orderId}`;
}

/** The amount to pay at the counter: the confirmed total, or the subtotal less the approved discount before it is saved. */
export function totalPayableAtPickup(order: Order) {
  return order.totalInCentavos ?? order.subtotalInCentavos - (order.approvedDiscountInCentavos ?? 0);
}

/** The Delivery fee line: "Free Delivery — ₱0" when it is nothing, otherwise the amount. */
export function deliveryFeeText(feeInCentavos: number) {
  return feeInCentavos === 0 ? `Free Delivery — ${formatPeso(0)}` : formatPeso(feeInCentavos);
}

/** The Customer's saved payment deadline (24 hours after placing, the same one the Order page shows), or null when the Order has no placing time. */
export function paymentDeadlineText(order: Pick<Order, "createdAt">) {
  return order.createdAt instanceof Date ? formatPlacedAt(paymentDeadline(order)) : null;
}

/** The "pay by" notice an Online payment email carries. */
export function deadlineNotice(order: Pick<Order, "createdAt">) {
  const deadline = paymentDeadlineText(order);
  if (!deadline) return null;
  return { text: `Pay by ${deadline}, or the order will be cancelled.`, html: `<p style="margin:16px 0 0;font-family:${t.sans};font-size:14px;line-height:21px;color:${t.body};"><span style="font-weight:500;color:${t.ink};">Pay by ${escapeHtml(deadline)}</span>, or the order will be cancelled.</p>` };
}

export function pickupBlock(instructions: PickupInstructions | null, order: Order) {
  const reminder = pickupReminder(order);
  if (!instructions && !reminder) return "";
  const line = (label: string, value: string) => `${emailStrong(label)} ${escapeHtml(value)}`;
  return emailPanel("Pickup instructions", [
    ...(instructions ? [line("Address:", instructions.address), line("Hours:", instructions.hours), ...(instructions.note ? [line("Note:", instructions.note)] : [])] : []),
    ...(reminder ? [line("Please bring:", reminder)] : []),
  ]);
}

/** Builds the subject, HTML and plain text of the COD + Pickup confirmation, so tests can render it without sending. */
export function renderPickupConfirmedEmail(order: Order, instructions: PickupInstructions | null, orderUrl: string) {
  const discount = order.approvedDiscountInCentavos ?? 0;
  const total = totalPayableAtPickup(order);
  const items = order.lines.map((l) => ({ name: `${l.productName} — ${l.sizeLabel} × ${l.quantity}`, amount: formatPeso(l.priceInCentavos * l.quantity) }));

  const html = renderEmailLayout({
    preheader: `Order #${order.id} is confirmed. Pay ${formatPeso(total)} in cash when you pick it up.`,
    eyebrow: `Order #${order.id}`,
    headline: "Your Pickup Order is confirmed",
    subtitle: `Pay ${formatPeso(total)} in cash when you collect it.`,
    content: [
      emailParagraph("Thank you for ordering from Bren Raphael's. Pay in cash when you collect your order."),
      emailRows(items.map((i) => ({ label: i.name, value: i.amount }))),
      emailRows([
        { label: "Subtotal", value: formatPeso(order.subtotalInCentavos) },
        ...(discount > 0 ? [{ label: "Senior/PWD discount", value: `-${formatPeso(discount)}` }] : []),
        { label: "Total payable upon pickup", value: formatPeso(total), strong: true },
      ]),
      pickupBlock(instructions, order),
    ].join("\n"),
    button: { label: "View Order", href: orderUrl },
  });

  const text = [
    `Your Pickup Order #${order.id} is confirmed.`,
    "Pay in cash when you collect your order.",
    "",
    "Your items:",
    ...items.map((i) => `${i.name}: ${i.amount}`),
    "",
    `Subtotal: ${formatPeso(order.subtotalInCentavos)}`,
    ...(discount > 0 ? [`Senior/PWD discount: -${formatPeso(discount)}`] : []),
    `Total payable upon pickup: ${formatPeso(total)}`,
    "",
    ...pickupInstructionLines(instructions, order),
    "",
    `View Order: ${orderUrl}`,
  ].join("\n");

  return { subject: `Order #${order.id} confirmed`, html, text };
}

/** Sends the Customer the confirmation of a Cash on Delivery Pickup Order after Staff confirm it. */
export async function sendOrderPickupConfirmedEmail(recipient: string, order: Order, email?: { id: string }) {
  const { transport, sender } = createBrevoTransport();
  const message = renderPickupConfirmedEmail(order, await loadPickupInstructions(), viewOrderUrl(order.id));
  const info = await transport.sendMail({ from: sender, to: recipient, ...message, ...stableMessageId(sender, email) });
  return typeof info?.messageId === "string" ? { messageId: info.messageId } : {};
}
