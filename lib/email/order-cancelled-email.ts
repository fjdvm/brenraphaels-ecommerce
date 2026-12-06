import type { Order } from "../orders/orders";
import { createBrevoTransport, requiredEnvironment } from "./brevo-transport";
import { emailPanel, emailParagraph, escapeHtml, renderEmailLayout } from "./layout";

/** The closing line of every cancelled email (epic-crms#914): a cancelled Order is never reopened, so the Customer orders again. */
export const ORDER_AGAIN = "You're welcome to order again anytime.";

/** Confirms that a Customer's Order was cancelled before dispatch: their own To pay cancel, or an approved request. */
export async function sendOrderCancelledEmail(recipient: string, order: Order) {
  const { transport, sender } = createBrevoTransport();
  const ordersUrl = `${requiredEnvironment("NEXT_PUBLIC_SITE_URL")}/profile/orders`;
  const shopUrl = `${requiredEnvironment("NEXT_PUBLIC_SITE_URL")}/products`;
  const line = `Your Order #${order.id} from Bren Raphael's has been cancelled.`;
  const money = order.paidAt
    ? "Your payment is being refunded through Xendit; we'll email you when it has been sent."
    : "Nothing was charged.";
  await transport.sendMail({
    from: sender,
    subject: `Order #${order.id} cancelled`,
    html: renderEmailLayout({
      preheader: line,
      eyebrow: `Order #${order.id}`,
      headline: "Your Order was cancelled",
      subtitle: money,
      content: [
        emailParagraph(line),
        order.cancelReason ? emailPanel("Reason", [escapeHtml(order.cancelReason)]) : "",
        emailParagraph(`${escapeHtml(ORDER_AGAIN)} <a href="${escapeHtml(shopUrl)}">Shop again</a> or view your orders below.`),
      ].join("\n"),
      button: { label: "View your orders", href: ordersUrl },
    }),
    text: [
      line,
      money,
      ...(order.cancelReason ? ["", `Reason: ${order.cancelReason}`] : []),
      "",
      `${ORDER_AGAIN} Shop again: ${shopUrl}`,
      "",
      "You can view your Order history at:",
      ordersUrl,
    ].join("\n"),
    to: recipient,
  });
}
