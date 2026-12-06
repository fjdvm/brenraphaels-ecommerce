import type { AppEmail } from "../notifications/gateway";
import { siteUrl } from "../site/site-url";

/**
 * The emails about a Customer's own cancel request in To ship (epic-crms#914). Both go through the outbox in the same
 * transaction as the change, keyed by the request, so a retry never sends twice. Neither names the Manager.
 */
const viewOrder = (orderId: number) => ({ label: "View your order", link: `${siteUrl()}/profile/orders?order=${orderId}` });

export function cancelRequestReceivedEmail(to: string, orderId: number): AppEmail {
  return {
    to,
    title: `We received your request to cancel Order #${orderId}`,
    body: "A manager will review your request and email you the decision. Your order stays as it is until then. If you already paid, your refund goes back through Xendit once the request is approved.",
    button: viewOrder(orderId),
  };
}

export function cancelRequestDeclinedEmail(to: string, orderId: number, reason: string): AppEmail {
  return {
    to,
    title: `Your request to cancel Order #${orderId} was declined`,
    body: `We couldn't cancel your order: ${reason}. Your order carries on as usual. If you have questions, reply from your order page and we'll help.`,
    button: viewOrder(orderId),
  };
}
