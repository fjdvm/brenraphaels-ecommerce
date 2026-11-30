import { formatPeso } from "../catalog/currency";
import { formatAddressLine } from "../address/format";
import type { Order } from "../orders/orders";
import { createBrevoTransport } from "./brevo-transport";
import { stableMessageId } from "./stable-message-id";
import { emailPanel, emailParagraph, emailRows, escapeHtml, renderEmailLayout } from "./layout";
import { totalPayableUponDelivery } from "./order-delivery-confirmed-email";
import { deadlineNotice, deliveryFeeText, payOrderUrl } from "./order-pickup-confirmed-email";
import { emailPaymentOffer, renderPaymentInstructions, type EmailPaymentOffer } from "./payment-instructions";
import { loadPaymentAccounts } from "../orders/payment-accounts";
import { xenditConfig } from "../payments/xendit";

/**
 * Builds the subject, HTML and plain text of the Online payment + Delivery confirmation, so tests can render it without
 * sending. `offer` is the shop's Payment accounts (number and QR) the Customer can pay into; omitted, no How to pay block.
 */
export function renderOnlineDeliveryConfirmedEmail(order: Order, payUrl: string, offer?: EmailPaymentOffer) {
  const discount = order.approvedDiscountInCentavos ?? 0;
  const fee = order.deliveryFeeInCentavos ?? 0;
  const feeText = deliveryFeeText(fee);
  const deadline = deadlineNotice(order);
  const total = totalPayableUponDelivery(order);
  const address = order.deliveryAddress ? formatAddressLine(order.deliveryAddress) : null;
  const items = order.lines.map((l) => ({ name: `${l.productName} — ${l.sizeLabel} × ${l.quantity}`, amount: formatPeso(l.priceInCentavos * l.quantity) }));
  const howToPay = offer ? renderPaymentInstructions(order.id, order.paymentMethod, total, offer) : null;

  const addressBlock = address ? emailPanel("Delivery address", [escapeHtml(address)]) : "";

  const html = renderEmailLayout({
    preheader: `Order #${order.id} is confirmed. Pay ${formatPeso(total)} online and we will deliver it.`,
    eyebrow: `Order #${order.id}`,
    headline: "Pay your Order",
    subtitle: `Your order is confirmed. Pay ${formatPeso(total)} online and we will deliver it.`,
    content: [
      emailParagraph("Your order is confirmed. Pay for it online and we will deliver it to your address."),
      emailRows(items.map((i) => ({ label: i.name, value: i.amount }))),
      emailRows([
        { label: "Subtotal", value: formatPeso(order.subtotalInCentavos) },
        ...(discount > 0 ? [{ label: "Senior/PWD discount", value: `-${formatPeso(discount)}` }] : []),
        { label: "Delivery fee", value: feeText },
        { label: "Total amount to pay", value: formatPeso(total), strong: true },
      ]),
      addressBlock,
      howToPay?.html ?? "",
      deadline?.html ?? "",
    ].join("\n"),
    button: { label: "Pay order", href: payUrl },
  });

  const text = [
    `Your Delivery Order #${order.id} is confirmed.`,
    "Pay for your order online and we will deliver it to your address.",
    "",
    "Your items:",
    ...items.map((i) => `${i.name}: ${i.amount}`),
    "",
    `Subtotal: ${formatPeso(order.subtotalInCentavos)}`,
    ...(discount > 0 ? [`Senior/PWD discount: -${formatPeso(discount)}`] : []),
    `Delivery fee: ${feeText}`,
    `Total amount to pay: ${formatPeso(total)}`,
    ...(address ? ["", `Delivery address: ${address}`] : []),
    ...(howToPay ? ["", ...howToPay.text] : []),
    ...(deadline ? ["", deadline.text] : []),
    "",
    `Pay order: ${payUrl}`,
  ].join("\n");

  return { subject: `Order #${order.id} confirmed`, html, text };
}

/**
 * Sends the Customer the confirmation of an Online payment Delivery Order once its fee is confirmed, with the shop's
 * active Payment accounts read from Commerce Settings at send time and each QR attached inline (signed links expire).
 */
export async function sendOrderOnlineDeliveryConfirmedEmail(recipient: string, order: Order, email?: { id: string }, paymentAccountId?: string) {
  const { transport, sender } = createBrevoTransport();
  // With Xendit on, the Customer pays on Xendit's page from the Pay order button: no account numbers to send.
  if (xenditConfig()) {
    const message = renderOnlineDeliveryConfirmedEmail(order, payOrderUrl(order.id));
    const info = await transport.sendMail({ from: sender, to: recipient, ...message, ...stableMessageId(sender, email) });
    return typeof info?.messageId === "string" ? { messageId: info.messageId } : {};
  }
  const accounts = await loadPaymentAccounts();
  // Staff chose one account when they confirmed: show only that one, if it is still active and fits the Order's method.
  const chosen = paymentAccountId ? accounts.filter((a) => a.id === paymentAccountId && a.method === order.paymentMethod) : [];
  const { offer, attachments } = await emailPaymentOffer(order.paymentMethod, chosen.length > 0 ? chosen : accounts);
  const message = renderOnlineDeliveryConfirmedEmail(order, payOrderUrl(order.id), offer);
  const info = await transport.sendMail({ from: sender, to: recipient, ...message, ...stableMessageId(sender, email), attachments });
  return typeof info?.messageId === "string" ? { messageId: info.messageId } : {};
}
