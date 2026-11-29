import { formatPeso } from "../catalog/currency";
import type { Order } from "../orders/orders";
import { createBrevoTransport } from "./brevo-transport";
import { stableMessageId } from "./stable-message-id";
import { emailParagraph, emailRows, renderEmailLayout } from "./layout";
import { loadPickupInstructions, pickupInstructionLines, type PickupInstructions } from "../pickup/instructions";
import { deadlineNotice, pickupBlock, totalPayableAtPickup, viewOrderUrl } from "./order-pickup-confirmed-email";

/** Builds the subject, HTML and plain text of the Online payment + Pickup confirmation, so tests can render it without sending. */
export function renderOnlinePickupConfirmedEmail(order: Order, orderUrl: string, instructions: PickupInstructions | null = null) {
  const discount = order.approvedDiscountInCentavos ?? 0;
  const total = totalPayableAtPickup(order);
  const deadline = deadlineNotice(order);
  const items = order.lines.map((l) => ({ name: `${l.productName} — ${l.sizeLabel} × ${l.quantity}`, amount: formatPeso(l.priceInCentavos * l.quantity) }));

  const html = renderEmailLayout({
    preheader: `Order #${order.id} is confirmed. Pay ${formatPeso(total)} online to get it ready for pickup.`,
    eyebrow: `Order #${order.id}`,
    headline: "Your Pickup Order is confirmed",
    subtitle: `Pay ${formatPeso(total)} online and we will get it ready for pickup.`,
    content: [
      emailParagraph("Thank you for ordering from Bren Raphael's. Pay for your order online and we will get it ready for pickup."),
      emailRows(items.map((i) => ({ label: i.name, value: i.amount }))),
      emailRows([
        { label: "Subtotal", value: formatPeso(order.subtotalInCentavos) },
        ...(discount > 0 ? [{ label: "Senior/PWD discount", value: `-${formatPeso(discount)}` }] : []),
        { label: "Total amount to pay", value: formatPeso(total), strong: true },
      ]),
      pickupBlock(instructions, order),
      deadline?.html ?? "",
    ].join("\n"),
    button: { label: "Pay for Your Order", href: orderUrl },
  });

  const text = [
    `Your Pickup Order #${order.id} is confirmed.`,
    "Pay for your order online and we will get it ready for pickup.",
    "",
    "Your items:",
    ...items.map((i) => `${i.name}: ${i.amount}`),
    "",
    `Subtotal: ${formatPeso(order.subtotalInCentavos)}`,
    ...(discount > 0 ? [`Senior/PWD discount: -${formatPeso(discount)}`] : []),
    `Total amount to pay: ${formatPeso(total)}`,
    "",
    ...pickupInstructionLines(instructions, order),
    ...(deadline ? ["", deadline.text] : []),
    "",
    `Pay for Your Order: ${orderUrl}`,
  ].join("\n");

  return { subject: `Order #${order.id} confirmed`, html, text };
}

/** Sends the Customer the confirmation of an Online payment Pickup Order after Staff confirm it. */
export async function sendOrderOnlinePickupConfirmedEmail(recipient: string, order: Order, email?: { id: string }) {
  const { transport, sender } = createBrevoTransport();
  const message = renderOnlinePickupConfirmedEmail(order, viewOrderUrl(order.id), await loadPickupInstructions());
  const info = await transport.sendMail({ from: sender, to: recipient, ...message, ...stableMessageId(sender, email) });
  return typeof info?.messageId === "string" ? { messageId: info.messageId } : {};
}
