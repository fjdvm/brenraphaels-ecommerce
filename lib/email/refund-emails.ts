import { eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { formatPeso } from "../catalog/currency";
import { orderRefunds } from "../db/schema";
import { createBrevoTransport, requiredEnvironment } from "./brevo-transport";
import { emailParagraph, renderEmailLayout } from "./layout";
import { viewOrderUrl } from "./order-pickup-confirmed-email";
import { stableMessageId } from "./stable-message-id";

/** One email per refund per kind: the occurrence is the refund's id, so a retry or resend is never a second email. */
export const REFUND_EMAIL_KINDS = ["refund-started", "refund-sent", "refund-need-account", "refund-account-reminder-3d", "refund-account-reminder-7d", "refund-failed"] as const;
export type RefundEmailKind = (typeof REFUND_EMAIL_KINDS)[number];

export type RefundEmail = {
  orderId: number; amountInCentavos: number; destinationMethod: "gcash" | "maya" | "bank-transfer" | null; link: string;
  /** The account the team sends it to, masked to its last four digits ("•••••••4567"). */
  destinationMasked?: string | null;
  /** The transfer's reference number, once a Manager marked the refund Refunded by hand. */
  reference?: string | null;
  /** The delivery fee left out of the refund after a failed delivery the Customer caused (owner's decision, 2026-12-06). */
  deliveryFeeKept?: { amountInCentavos: number; reason: string } | null;
};

/** Why the fee was kept, in the Customer's words; the reasons are the failed-delivery reasons Staff record. */
const KEPT_BECAUSE: Record<string, string> = {
  "Customer not home": "no one was home to receive the Order.",
  "Wrong or incomplete address": "the address given was wrong or incomplete.",
  "Refused the item": "the Order was refused at the door.",
};

/** The kept delivery fee saved on a refund, or null. */
export function deliveryFeeKeptOf(refund: Pick<typeof orderRefunds.$inferSelect, "deliveryFeeKeptInCentavos" | "deliveryFeeKeptReason">) {
  return refund.deliveryFeeKeptInCentavos && refund.deliveryFeeKeptReason
    ? { amountInCentavos: refund.deliveryFeeKeptInCentavos, reason: refund.deliveryFeeKeptReason } : null;
}

function keptNote(kept: RefundEmail["deliveryFeeKept"]): string | null {
  if (!kept) return null;
  return `The delivery fee of ${formatPeso(kept.amountInCentavos)} is not refunded: the rider made the trip, but ${KEPT_BECAUSE[kept.reason] ?? "the Order could not be delivered."}`;
}

const destination = (method: RefundEmail["destinationMethod"]) =>
  method === "gcash" ? "GCash" : method === "maya" ? "Maya" : method === "bank-transfer" ? "bank account" : "account";

export const refundDestinationLink = (refundId: string) => `${requiredEnvironment("NEXT_PUBLIC_SITE_URL").replace(/\/+$/, "")}/profile/refunds/${encodeURIComponent(refundId)}`;

export function renderRefundEmail(kind: RefundEmailKind, refund: RefundEmail) {
  const amount = formatPeso(refund.amountInCentavos);
  const order = `Order #${refund.orderId}`;
  const copy = {
    // Refunds are sent by hand since 2026-12-13: this is the approval, and "refund-sent" follows once the team sent it.
    "refund-started": {
      subject: `Your ${amount} refund for ${order} was approved`,
      line: `Your refund of ${amount} was approved. Our team will send it to your ${destination(refund.destinationMethod)}${refund.destinationMasked ? ` ${refund.destinationMasked}` : ""}.`,
      more: "We'll email you again once it has been sent.",
      headline: "Your refund was approved",
      button: { label: "View your Order", href: viewOrderUrl(refund.orderId) },
    },
    "refund-sent": {
      subject: `Your refund for ${order} has been sent`,
      line: `Your refund of ${amount} has been sent to your ${destination(refund.destinationMethod)}${refund.destinationMasked ? ` ${refund.destinationMasked}` : ""}.`,
      more: `${refund.reference ? `Reference number: ${refund.reference}. ` : ""}It may take a short while to show in your account.`,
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
    // Bank refund reminders at 3 and 7 days (epic-crms#914). The money never expires; it waits for the account.
    "refund-account-reminder-3d": {
      subject: `Reminder: tell us where to send your ${amount} refund`,
      line: `Your ${amount} refund for ${order} is ready, but we don't know where to send it yet. Tell us which GCash, Maya or bank account to use.`,
      more: "Your refund doesn't expire. We send it as soon as you save your account details.",
      headline: "Your refund is waiting for you",
      button: { label: "Give your account details", href: refund.link },
    },
    "refund-account-reminder-7d": {
      subject: `Your ${amount} refund for ${order} is still waiting`,
      line: `We still need your GCash, Maya or bank account to send your ${amount} refund for ${order}.`,
      more: "Your refund doesn't expire. If you need help, reply from your order page and our team will reach out.",
      headline: "We're still holding your refund",
      button: { label: "Give your account details", href: refund.link },
    },
    // Xendit refused the refund (epic-crms#914): the team retries it, switches it to a payout or sends it by hand.
    "refund-failed": {
      subject: `Your refund for ${order} is delayed`,
      line: `We tried to send your ${amount} refund for ${order}, but the payment provider couldn't complete it.`,
      more: "Your money is safe. Our team is fixing it now, and we'll email you as soon as it's on its way.",
      headline: "Your refund is delayed",
      button: { label: "View your Order", href: viewOrderUrl(refund.orderId) },
    },
  }[kind];
  const note = keptNote(refund.deliveryFeeKept);
  const html = renderEmailLayout({
    preheader: copy.line,
    eyebrow: order,
    headline: copy.headline,
    subtitle: `${amount} for ${order}.`,
    content: [emailParagraph(copy.line), ...(note ? [emailParagraph(note)] : []), emailParagraph(copy.more)].join("\n"),
    button: copy.button,
  });
  const text = [copy.line, ...(note ? ["", note] : []), "", copy.more, "", `${copy.button.label}: ${copy.button.href}`].join("\n");
  return { subject: copy.subject, html, text };
}

/** Reads what the email says from the saved refund, so a retry says the same thing. */
export async function loadRefundEmail<Q extends PgQueryResultHKT, S extends Record<string, unknown>>(db: PgDatabase<Q, S>, refundId: string): Promise<RefundEmail | null> {
  const [refund] = await db.select().from(orderRefunds).where(eq(orderRefunds.id, refundId));
  if (!refund) return null;
  return { orderId: refund.orderId, amountInCentavos: refund.amountInCentavos, destinationMethod: refund.destinationMethod, link: refundDestinationLink(refund.id), deliveryFeeKept: deliveryFeeKeptOf(refund) };
}

export async function sendRefundEmail(kind: RefundEmailKind, recipient: string, refund: RefundEmail, email?: { id: string }) {
  const { transport, sender } = createBrevoTransport();
  const info = await transport.sendMail({ from: sender, to: recipient, ...renderRefundEmail(kind, refund), ...stableMessageId(sender, email) });
  return typeof info?.messageId === "string" ? { messageId: info.messageId } : {};
}
