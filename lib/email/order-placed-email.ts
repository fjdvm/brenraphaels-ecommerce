import type { Order } from "../orders/orders";
import { FEE_TO_FOLLOW_COPY } from "@/lib/orders/fee-to-follow-copy";
import { FREE_DELIVERY_CONFIRMATION_NOTICE } from "@/lib/orders/free-delivery";
import { formatPeso } from "../catalog/currency";
import { formatPlacedAt, orderAmountPaidInCentavos, paymentDeadline } from "../orders/order-view";
import { isPrepaid } from "../orders/payment-methods";
import { loadPickupInstructions, pickupInstructionLines } from "../pickup/instructions";
import { createBrevoTransport, requiredEnvironment } from "./brevo-transport";
import { emailParagraph, emailRows, emailTextBody, renderEmailLayout } from "./layout";

/** Sends the Customer confirmation that their Order was placed. */
export async function sendOrderPlacedEmail(recipient: string, order: Order) {
  if (isPayFirst(order)) return sendCompletePaymentEmail(recipient, order);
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

/** An online Order is pay first: its amounts were fixed at checkout, so it is already confirmed and waits only for payment. */
function isPayFirst(order: Order) {
  return order.fulfillmentMethod === "delivery" && isPrepaid(order.paymentMethod) && order.status === "confirmed";
}

/** Pay first: the final total, the deadline and a link back to Xendit, in case the Customer left before paying. */
async function sendCompletePaymentEmail(recipient: string, order: Order) {
  const { transport, sender } = createBrevoTransport();
  const total = formatPeso(orderAmountPaidInCentavos(order));
  const deadline = formatPlacedAt(paymentDeadline(order));
  const orderUrl = `${requiredEnvironment("NEXT_PUBLIC_SITE_URL")}/checkout/placed/${order.id}`;
  const line = `Your Order is saved. Pay ${total} on Xendit's secure page by ${deadline} and it goes straight to the shop. We'll email your receipt once it's paid.`;
  const discount = order.approvedDiscountInCentavos ?? 0;
  const fee = order.deliveryFeeInCentavos ?? 0;
  const items = order.lines.map((item) => ({ label: `${item.productName} — ${item.sizeLabel} × ${item.quantity}`, value: formatPeso(item.priceInCentavos * item.quantity) }));
  const totals = [
    { label: "Subtotal", value: formatPeso(order.subtotalInCentavos) },
    ...(discount > 0 ? [{ label: "Senior/PWD discount", value: `−${formatPeso(discount)}` }] : []),
    { label: "Delivery fee", value: fee === 0 && order.freeDelivery ? "Free" : formatPeso(fee) },
    { label: "Total to pay", value: total, strong: true },
  ];
  await transport.sendMail({
    from: sender,
    to: recipient,
    subject: `Order #${order.id}: complete your payment`,
    html: renderEmailLayout({
      preheader: line,
      eyebrow: `Order #${order.id}`,
      headline: "Complete your payment",
      subtitle: "Thank you for your order from Bren Raphael's.",
      content: [emailParagraph(line), emailRows(items), emailRows(totals)].join("\n"),
      button: { label: "Pay now", href: orderUrl },
    }),
    text: [
      "Thank you for your order from Bren Raphael's.", "", line, "",
      ...items.map((row) => `${row.label}: ${row.value}`), "",
      ...totals.map((row) => `${row.label}: ${row.value}`), "",
      `Pay now: ${orderUrl}`,
    ].join("\n"),
  });
}
