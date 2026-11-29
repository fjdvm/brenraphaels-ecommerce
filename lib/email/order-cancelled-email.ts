import type { Order } from "../orders/orders";
import { createBrevoTransport, requiredEnvironment } from "./brevo-transport";
import { emailPanel, emailParagraph, escapeHtml, renderEmailLayout } from "./layout";

/** Confirms that a Customer's Order was cancelled before dispatch. */
export async function sendOrderCancelledEmail(recipient: string, order: Order) {
  const { transport, sender } = createBrevoTransport();
  const ordersUrl = `${requiredEnvironment("NEXT_PUBLIC_SITE_URL")}/profile/orders`;
  const line = `Your Order #${order.id} from Bren Raphael's has been cancelled.`;
  await transport.sendMail({
    from: sender,
    subject: `Order #${order.id} cancelled`,
    html: renderEmailLayout({
      preheader: line,
      eyebrow: `Order #${order.id}`,
      headline: "Your Order was cancelled",
      subtitle: "Your cancellation request was approved.",
      content: [
        emailParagraph(line),
        order.cancelReason ? emailPanel("Reason", [escapeHtml(order.cancelReason)]) : "",
      ].join("\n"),
      button: { label: "View your orders", href: ordersUrl },
    }),
    text: [
      line,
      ...(order.cancelReason ? ["", `Reason: ${order.cancelReason}`] : []),
      "",
      "You can view your Order history at:",
      ordersUrl,
    ].join("\n"),
    to: recipient,
  });
}
