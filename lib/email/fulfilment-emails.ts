import { formatPeso } from "../catalog/currency";
import { formatPlacedAt } from "../orders/order-view";
import type { Order } from "../orders/orders";
import { loadPickupInstructions, pickupInstructionLines, type PickupInstructions } from "../pickup/instructions";
import { createBrevoTransport } from "./brevo-transport";
import { EMAIL_TOKENS as t, emailNote as note, emailPanel as panel, emailParagraph, emailStrong as strong, escapeHtml, renderEmailLayout } from "./layout";
import { pickupBlock, viewOrderUrl } from "./order-pickup-confirmed-email";
import { stableMessageId } from "./stable-message-id";
import { loadDeliveryProof, type DeliveryProof } from "../orders/delivery-proof";

/**
 * The four fulfilment Status emails (epic-crms#608). Each has one stable id per Order (`order-<id>-<kind>`), so a
 * repeated save, a retry or a Resend of the same event can never be a second email.
 */
export const FULFILMENT_EMAIL_KINDS = ["preparing", "dispatched", "ready-for-pickup", "completed"] as const;
export type FulfilmentEmailKind = (typeof FULFILMENT_EMAIL_KINDS)[number];

type Rendered = { subject: string; html: string; text: string };

const view = (url: string) => ({ label: "View Order", href: url });

/** Preparing: sent only when the Order first enters Preparing. */
export function renderPreparingEmail(order: Order, orderUrl: string): Rendered {
  const line = `We're now preparing Order #${order.id}.`;
  const next = order.fulfillmentMethod === "pickup" ? "We'll email you again when it is ready for pickup." : "We'll email you again when it is out for delivery.";
  return {
    subject: `Order #${order.id} is being prepared`,
    html: renderEmailLayout({ preheader: line, eyebrow: `Order #${order.id}`, headline: "We're preparing your order", subtitle: next, content: [emailParagraph(line), note(next)].join("\n"), button: view(orderUrl) }),
    text: [line, next, "", `View Order: ${orderUrl}`].join("\n"),
  };
}

/** Dispatched (Out for delivery): the courier, and Track Your Order only when Staff saved a link. Rider details never go to the Customer. */
export function renderDispatchedEmail(order: Order, orderUrl: string): Rendered {
  const courier = order.courier;
  const name = courier?.name ?? "our courier";
  const link = courier?.trackingUrl ?? null;
  const line = `Your order is on the way! Order #${order.id} has been dispatched with ${name}.`;
  const body = [
    panel("Courier", [`${strong("Courier:")} ${escapeHtml(name)}`, ...(link ? [] : ["A tracking link is not available yet."])]),
    link ? note(`The tracking link is from ${escapeHtml(name)} and may stop working after delivery. <a href="${escapeHtml(orderUrl)}" style="color:${t.primary};">View Order</a>`) : "",
  ];
  return {
    subject: `Order #${order.id} is on its way`,
    html: renderEmailLayout({
      preheader: line, eyebrow: `Order #${order.id}`, headline: "Your order is on the way", subtitle: `Dispatched with ${name}.`,
      content: [emailParagraph(line), ...body].join("\n"),
      button: link ? { label: "Track Your Order", href: link } : view(orderUrl),
    }),
    text: [line, "", ...(link ? [`Track Your Order: ${link}`, "", `The tracking link is from ${name} and may stop working after delivery.`] : [`Courier: ${name}`, "A tracking link is not available yet."]), "", `View Order: ${orderUrl}`].join("\n"),
  };
}

/** Ready for pickup: where and when to collect it. */
export function renderReadyForPickupEmail(order: Order, instructions: PickupInstructions | null, orderUrl: string): Rendered {
  const line = `Order #${order.id} is ready for pickup.`;
  return {
    subject: `Order #${order.id} is ready for pickup`,
    html: renderEmailLayout({ preheader: line, eyebrow: `Order #${order.id}`, headline: "Your order is ready for pickup", subtitle: "Come by whenever you're ready.", content: [emailParagraph(line), pickupBlock(instructions)].join("\n"), button: view(orderUrl) }),
    text: [line, "", ...pickupInstructionLines(instructions), "", `View Order: ${orderUrl}`].join("\n"),
  };
}

/** Delivered or Picked up. A Cash on Delivery Order whose cash Staff recorded also confirms the payment collected, in this one email. */
export function renderCompletedEmail(order: Order, orderUrl: string, proof: DeliveryProof | null = null): Rendered {
  const pickup = order.fulfillmentMethod === "pickup";
  const done = pickup ? "picked up" : "delivered";
  const line = `Order #${order.id} was ${done}. Thank you for ordering from Bren Raphael's.`;
  const collected = order.paymentMethod === "cash-on-delivery" ? order.codCollected ?? null : null;
  const collectedText = collected ? `Payment collected: ${formatPeso(collected.amountInCentavos)} on ${formatPlacedAt(collected.at)}.` : null;
  const window = `You have 24 hours from ${pickup ? "pickup" : "delivery"} to request a refund. Marking the order received closes the window early.`;
  // Proof of delivery (owner's decision, 2026-12-06): the courier's own record, not a photo Staff took.
  const proofLines = !pickup && proof ? [
    ...(proof.deliveredAt ? [`Delivered: ${formatPlacedAt(proof.deliveredAt)}`] : []),
    ...(proof.link ? [`Delivery details from ${proof.courier}: ${proof.link}`] : []),
  ] : [];
  return {
    subject: `Order #${order.id} ${done}`,
    html: renderEmailLayout({
      preheader: collectedText ? `${line} ${collectedText}` : line,
      eyebrow: `Order #${order.id}`,
      headline: pickup ? "Your order was picked up" : "Your order was delivered",
      subtitle: "Thank you for ordering from Bren Raphael's.",
      content: [
        emailParagraph(line),
        collected ? panel("Payment collected", [`${strong(formatPeso(collected.amountInCentavos))} on ${escapeHtml(formatPlacedAt(collected.at))}`]) : "",
        !pickup && proof ? panel("Proof of delivery", [
          ...(proof.deliveredAt ? [`${strong("Delivered:")} ${escapeHtml(formatPlacedAt(proof.deliveredAt))}`] : []),
          ...(proof.photo ? [`<img src="${escapeHtml(proof.photo)}" alt="Proof of delivery photo" width="240" style="max-width:100%;border-radius:8px;" />`] : []),
          ...(proof.link ? [`<a href="${escapeHtml(proof.link)}" style="color:${t.primary};">See the delivery details from ${escapeHtml(proof.courier)}</a>`] : []),
        ]) : "",
        note(escapeHtml(window)),
      ].join("\n"),
      button: view(orderUrl),
    }),
    text: [line, ...(collectedText ? ["", collectedText] : []), ...(proofLines.length ? ["", ...proofLines] : []), "", window, "", `View Order: ${orderUrl}`].join("\n"),
  };
}

/** Renders the email of `kind` for this Order as it is now; the one place that decides each kind's content. */
export async function renderFulfilmentEmail(kind: FulfilmentEmailKind, order: Order): Promise<Rendered> {
  const url = viewOrderUrl(order.id);
  if (kind === "preparing") return renderPreparingEmail(order, url);
  if (kind === "dispatched") return renderDispatchedEmail(order, url);
  if (kind === "ready-for-pickup") return renderReadyForPickupEmail(order, await loadPickupInstructions(), url);
  if (order.fulfillmentMethod !== "delivery") return renderCompletedEmail(order, url);
  const lalamove = await loadDeliveryProof(order.id).catch(() => null);
  const manual = order.deliveryProofUrl ? { courier: order.courier?.name ?? "the courier", deliveredAt: null, link: order.deliveryProofUrl, photo: null } : null;
  return renderCompletedEmail(order, url, lalamove ?? manual);
}

/** Sends one fulfilment email under its stable id and hands back Notification's accepted message id. */
export async function sendFulfilmentEmail(kind: FulfilmentEmailKind, recipient: string, order: Order, email?: { id: string }) {
  const { transport, sender } = createBrevoTransport();
  const message = await renderFulfilmentEmail(kind, order);
  const info = await transport.sendMail({ from: sender, to: recipient, ...message, ...stableMessageId(sender, email) });
  return typeof info?.messageId === "string" ? { messageId: info.messageId } : {};
}
