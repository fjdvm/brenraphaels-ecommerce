import { formatPeso } from "../catalog/currency";
import type { Order } from "../orders/orders";
import { createBrevoTransport, requiredEnvironment } from "./brevo-transport";
import { stableMessageId } from "./stable-message-id";
import { emailPanel, emailParagraph, escapeHtml, renderEmailLayout } from "./layout";
import { viewOrderUrl } from "./order-pickup-confirmed-email";

/** The email kind recorded in `order_email_outcomes` when Staff reject or cancel an Order from CREOMS. */
export const ORDER_CANCELLED_BY_SHOP_EMAIL_KIND = "cancelled-by-shop";

/**
 * Builds the email a Customer gets when Staff reject a placed Order or cancel one before it is dispatched: Staff's
 * reason, whether any money is owed back, and links to the Order and the shop. "We couldn't accept your Order" before
 * confirmation; "Your Order was cancelled" after.
 */
export function renderOrderCancelledByShopEmail(order: Order, orderUrl: string, shopUrl: string) {
  const rejected = !order.confirmedAt;
  const title = rejected ? "We couldn't accept your Order" : "Your Order was cancelled";
  const reason = order.cancelReason?.trim() || null;
  const paid = Boolean(order.paidAt);
  const money = paid
    ? `You paid ${formatPeso(order.totalInCentavos ?? order.subtotalInCentavos)} for this Order. We're refunding it to you, and we'll email you when the refund is on its way.`
    : "You have not been charged for this Order.";
  const stock = "The items are back in stock for other orders.";

  const reasonBlock = reason ? emailPanel("Reason", [escapeHtml(reason)]) : "";

  const html = renderEmailLayout({
    preheader: `${title}: Order #${order.id}.${reason ? ` ${reason}` : ""}`,
    eyebrow: `Order #${order.id}`,
    headline: title,
    subtitle: paid ? "We're refunding your payment." : "You have not been charged for this Order.",
    content: [
      emailParagraph(rejected
        ? "Thank you for ordering from Bren Raphael's. We're sorry, we couldn't accept this Order."
        : "We're sorry, we had to cancel this Order."),
      reasonBlock,
      emailParagraph(money),
      emailParagraph(stock),
    ].join("\n"),
    secondaryButton: { label: "View Order", href: orderUrl },
    button: { label: "Shop again", href: shopUrl },
  });

  const text = [
    `${title}: Order #${order.id} from Bren Raphael's.`,
    ...(reason ? ["", `Reason: ${reason}`] : []),
    "",
    money,
    stock,
    "",
    `View Order: ${orderUrl}`,
    `Shop again: ${shopUrl}`,
  ].join("\n");

  return { subject: rejected ? `Order #${order.id} could not be accepted` : `Order #${order.id} cancelled`, html, text };
}

/** Sends the shop-cancellation email. Recorded once per Order by the caller, so a repeat never sends a second. */
export async function sendOrderCancelledByShopEmail(recipient: string, order: Order, email?: { id: string }) {
  const { transport, sender } = createBrevoTransport();
  const shopUrl = `${requiredEnvironment("NEXT_PUBLIC_SITE_URL").replace(/\/$/, "")}/products`;
  const message = renderOrderCancelledByShopEmail(order, viewOrderUrl(order.id), shopUrl);
  const info = await transport.sendMail({ from: sender, to: recipient, ...message, ...stableMessageId(sender, email) });
  return typeof info?.messageId === "string" ? { messageId: info.messageId } : {};
}
