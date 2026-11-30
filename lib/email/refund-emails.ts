import { eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { formatPeso } from "../catalog/currency";
import { orderRefunds } from "../db/schema";
import { createBrevoTransport, requiredEnvironment } from "./brevo-transport";
import { emailParagraph, renderEmailLayout } from "./layout";
import { viewOrderUrl } from "./order-pickup-confirmed-email";
import { stableMessageId } from "./stable-message-id";

/** One email per refund per kind: the occurrence is the refund's id, so a retry or resend is never a second email. */
export const REFUND_EMAIL_KINDS = ["refund-started", "refund-sent", "refund-need-account"] as const;
export type RefundEmailKind = (typeof REFUND_EMAIL_KINDS)[number];

export type RefundEmail = { orderId: number; amountInCentavos: number; destinationMethod: "gcash" | "maya" | "bank-transfer" | null; link: string };

const destination = (method: RefundEmail["destinationMethod"]) =>
  method === "gcash" ? "GCash" : method === "maya" ? "Maya" : method === "bank-transfer" ? "bank account" : "account";

export const refundDestinationLink = (refundId: string) => `${requiredEnvironment("NEXT_PUBLIC_SITE_URL").replace(/\/+$/, "")}/profile/refunds/${encodeURIComponent(refundId)}`;

export function renderRefundEmail(kind: RefundEmailKind, refund: RefundEmail) {
  const amount = formatPeso(refund.amountInCentavos);
  const order = `Order #${refund.orderId}`;
  const copy = {
    "refund-started": {
      subject: `Your ${amount} refund for ${order} is on its way`,
      line: `${amount} is on its way back to your ${destination(refund.destinationMethod)}.`,
      more: "We'll email you again once it has been sent.",
      headline: "Your refund is on its way",
      button: { label: "View your Order", href: viewOrderUrl(refund.orderId) },
    },
    "refund-sent": {
      subject: `Your refund for ${order} has been sent`,
      line: `Your refund of ${amount} has been sent to your ${destination(refund.destinationMethod)}.`,
      more: "It may take a short while to show in your account.",
      headline: "Your refund was sent",
      button: { label: "View your Order", href: viewOrderUrl(refund.orderId) },
    },
    "refund-need-account": {
      subject: `Tell us where to send your ${amount} refund`,
      line: `We're refunding ${amount} for ${order}. Tell us which GCash, Maya or bank account to send it to.`,
      more: "We send it as soon as you save your account details.",
      headline: "Where should we send your refund?",
      button: { label: "Give your account details", href: refund.link },
    },
  }[kind];
  const html = renderEmailLayout({
    preheader: copy.line,
    eyebrow: order,
    headline: copy.headline,
    subtitle: `${amount} for ${order}.`,
    content: [emailParagraph(copy.line), emailParagraph(copy.more)].join("\n"),
    button: copy.button,
  });
  const text = [copy.line, "", copy.more, "", `${copy.button.label}: ${copy.button.href}`].join("\n");
  return { subject: copy.subject, html, text };
}

/** Reads what the email says from the saved refund, so a retry says the same thing. */
export async function loadRefundEmail<Q extends PgQueryResultHKT, S extends Record<string, unknown>>(db: PgDatabase<Q, S>, refundId: string): Promise<RefundEmail | null> {
  const [refund] = await db.select().from(orderRefunds).where(eq(orderRefunds.id, refundId));
  if (!refund) return null;
  return { orderId: refund.orderId, amountInCentavos: refund.amountInCentavos, destinationMethod: refund.destinationMethod, link: refundDestinationLink(refund.id) };
}

export async function sendRefundEmail(kind: RefundEmailKind, recipient: string, refund: RefundEmail, email?: { id: string }) {
  const { transport, sender } = createBrevoTransport();
  const info = await transport.sendMail({ from: sender, to: recipient, ...renderRefundEmail(kind, refund), ...stableMessageId(sender, email) });
  return typeof info?.messageId === "string" ? { messageId: info.messageId } : {};
}
