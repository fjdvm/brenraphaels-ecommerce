import { formatPeso } from "../catalog/currency";
import type { Order } from "../orders/orders";
import { createBrevoTransport, requiredEnvironment } from "./brevo-transport";
import { emailNote, emailParagraph, emailRows, renderEmailLayout } from "./layout";

/** Sends the Customer the total after staff confirm a Delivery fee. */
export async function sendOrderConfirmedEmail(recipient: string, order: Order) {
  if (order.deliveryFeeInCentavos === null) {
    throw new Error("A confirmed Delivery Order must include its Delivery fee.");
  }

  const { transport, sender } = createBrevoTransport();
  const total = order.subtotalInCentavos + order.deliveryFeeInCentavos;
  const ordersUrl = `${requiredEnvironment("NEXT_PUBLIC_SITE_URL")}/profile/orders`;
  await transport.sendMail({
    from: sender,
    subject: `Order #${order.id} confirmed`,
    html: renderEmailLayout({
      preheader: `Your Delivery Order is confirmed. Updated total: ${formatPeso(total)}.`,
      eyebrow: `Order #${order.id}`,
      headline: "Your Delivery Order is confirmed",
      subtitle: `Updated total: ${formatPeso(total)}`,
      content: [
        emailParagraph("Your Delivery Order from Bren Raphael's is confirmed."),
        emailRows([
          { label: "Items subtotal", value: formatPeso(order.subtotalInCentavos) },
          { label: "Delivery fee", value: formatPeso(order.deliveryFeeInCentavos) },
          { label: "Updated total", value: formatPeso(total), strong: true },
        ]),
        `<div style="height:16px;"></div>`,
        emailNote("Not okay with the fee? You can cancel for free from My orders before we pack your order."),
      ].join("\n"),
      button: { label: "View your Order", href: ordersUrl },
    }),
    text: [
      "Your Delivery Order from Bren Raphael's is confirmed.",
      "",
      `Items subtotal: ${formatPeso(order.subtotalInCentavos)}`,
      `Delivery fee: ${formatPeso(order.deliveryFeeInCentavos)}`,
      `Updated total: ${formatPeso(total)}`,
      "",
      "Not okay with the fee? You can cancel for free from My orders before we pack your order.",
      "",
      `View your Order: ${ordersUrl}`,
    ].join("\n"),
    to: recipient,
  });
}
