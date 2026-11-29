import type { Order } from "../orders/orders";
import { FEE_TO_FOLLOW_COPY } from "@/lib/orders/fee-to-follow-copy";
import { FREE_DELIVERY_CONFIRMATION_NOTICE } from "@/lib/orders/free-delivery";
import { formatPeso } from "../catalog/currency";
import { loadPickupInstructions, pickupInstructionLines } from "../pickup/instructions";
import { createBrevoTransport, requiredEnvironment } from "./brevo-transport";
import { emailParagraph, emailRows, emailTextBody, renderEmailLayout } from "./layout";

/** Sends the Customer confirmation that their Order was placed. */
export async function sendOrderPlacedEmail(recipient: string, order: Order) {
  const { transport, sender } = createBrevoTransport();
  const lines = order.lines.map((line) => (
    `${line.productName} — ${line.sizeLabel} × ${line.quantity}: ${formatPeso(line.priceInCentavos * line.quantity)}`
  ));

  const pickup = order.fulfillmentMethod === "pickup" ? pickupInstructionLines(await loadPickupInstructions(), order) : [];

  const delivery = order.fulfillmentMethod === "delivery";
  const status = delivery
    ? `Your Delivery Order is placed. ${order.freeDelivery ? `Delivery: Free. ${FREE_DELIVERY_CONFIRMATION_NOTICE}.` : FEE_TO_FOLLOW_COPY}`
    : "Your Pickup Order is confirmed. Please pay cash when you collect it.";
  const fee = delivery ? (order.freeDelivery ? "Free" : "To be confirmed") : "None (Pickup)";
  const ordersUrl = `${requiredEnvironment("NEXT_PUBLIC_SITE_URL")}/profile/orders`;

  await transport.sendMail({
    from: sender,
    subject: `Order #${order.id} ${delivery ? "placed" : "confirmed"}`,
    html: renderEmailLayout({
      preheader: status,
      eyebrow: `Order #${order.id}`,
      headline: delivery ? "Your order is placed" : "Your Pickup Order is confirmed",
      subtitle: "Thank you for your order from Bren Raphael's.",
      content: [
        emailParagraph(status),
        pickup.length ? emailTextBody(pickup.join("\n")) : "",
        emailRows(order.lines.map((line) => ({ label: `${line.productName} — ${line.sizeLabel} × ${line.quantity}`, value: formatPeso(line.priceInCentavos * line.quantity) }))),
        emailRows([
          { label: "Subtotal", value: formatPeso(order.subtotalInCentavos), strong: true },
          { label: "Delivery fee", value: fee },
        ]),
      ].join("\n"),
      button: { label: "View your order", href: ordersUrl },
    }),
    text: [
      "Thank you for your order from Bren Raphael's.",
      "",
      status,
      "",
      ...(pickup.length ? [...pickup, ""] : []),
      "Your items:",
      ...lines,
      "",
      `Subtotal: ${formatPeso(order.subtotalInCentavos)}`,
      `Delivery fee: ${fee}`,
      "",
      `View your order: ${ordersUrl}`,
    ].join("\n"),
    to: recipient,
  });
}
