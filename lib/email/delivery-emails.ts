import { eq } from "drizzle-orm";

import type { getDatabase } from "../db";
import { orderLalamoveBookings } from "../db/schema";
import { LALAMOVE_FAILED_MESSAGE } from "../orders/lalamove-failure";
import { createBrevoTransport } from "./brevo-transport";
import { emailNote as note, emailPanel as panel, emailParagraph, escapeHtml, renderEmailLayout } from "./layout";
import { viewOrderUrl } from "./order-pickup-confirmed-email";
import { stableMessageId } from "./stable-message-id";

/**
 * The Lalamove delivery emails to the Customer (owner's decision, 2026-12-06), one per event Lalamove reports and never on a
 * timer. Each is sent once per booking (`occurrence` is the booking id; for a rider, the booking and the rider), so a rebook
 * or a second rider emails again. Rider details go to the Customer, as Track Order already shows them.
 */
export const DELIVERY_EMAIL_KINDS = ["rider-assigned", "picked-up", "finding-rider", "delivery-delayed", "delivery-failed"] as const;
export type DeliveryEmailKind = (typeof DELIVERY_EMAIL_KINDS)[number];

export type DeliveryEmailBooking = {
  orderId: number;
  bookingId: string;
  riderName: string | null;
  riderPlate: string | null;
  riderPhone: string | null;
  shareLink: string | null;
};

type Rendered = { subject: string; html: string; text: string };

/** The booking id an occurrence names: `<bookingId>` or `<bookingId>.<driverId>`. */
export function bookingIdOf(occurrence: string): string {
  return occurrence.split(".")[0];
}

function riderLines(booking: DeliveryEmailBooking): string[] {
  return [
    booking.riderName ? `Rider: ${booking.riderName}` : null,
    booking.riderPlate ? `Plate number: ${booking.riderPlate}` : null,
    booking.riderPhone ? `Phone: ${booking.riderPhone}` : null,
  ].filter((line): line is string => line !== null);
}

export function renderDeliveryEmail(kind: DeliveryEmailKind, booking: DeliveryEmailBooking, orderUrl: string): Rendered {
  const id = booking.orderId;
  const rider = riderLines(booking);
  const riderPanel = rider.length ? panel("Your rider", rider.map(escapeHtml)) : "";
  const track = booking.shareLink ? { label: "Track Your Order", href: booking.shareLink } : { label: "View Order", href: orderUrl };
  const trackText = booking.shareLink ? [`Track Your Order: ${booking.shareLink}`] : [];
  const copy: Record<DeliveryEmailKind, { subject: string; headline: string; line: string; extra?: string; button: { label: string; href: string }; withRider: boolean }> = {
    "rider-assigned": {
      subject: `Order #${id}: a rider is on the way to pick it up`,
      headline: "A rider accepted your delivery",
      line: `A Lalamove rider accepted the delivery of Order #${id} and is heading to our shop to pick it up.`,
      button: track, withRider: true,
    },
    "picked-up": {
      subject: `Order #${id} was picked up by your rider`,
      headline: "Your order is with the rider",
      line: `Your rider picked up Order #${id} and is on the way to you. Please keep your phone close so the rider can reach you.`,
      button: track, withRider: true,
    },
    "finding-rider": {
      subject: `Order #${id}: we're finding a new rider`,
      headline: "We're finding a new rider",
      line: `The Lalamove rider for Order #${id} couldn't take it. Your order is still with us, and we're booking a new rider.`,
      extra: "We'll email you again when a rider accepts.",
      button: { label: "View Order", href: orderUrl }, withRider: false,
    },
    // Lalamove found no rider at all (the booking expired, epic-crms#914): the goods never left, and the shop books again.
    "delivery-delayed": {
      subject: `Order #${id} is delayed: no rider was available`,
      headline: "Your delivery is delayed",
      line: `Lalamove couldn't find a rider for Order #${id}, so it hasn't left our shop yet. Your order is safe with us, and we're booking a rider again.`,
      extra: "We'll email you as soon as a rider accepts. You don't need to do anything.",
      button: { label: "View Order", href: orderUrl }, withRider: false,
    },
    "delivery-failed": {
      subject: `We couldn't deliver Order #${id}`,
      headline: "We couldn't deliver your order",
      line: LALAMOVE_FAILED_MESSAGE,
      extra: "There's nothing you need to do. We'll email you once your refund is on its way.",
      button: { label: "View Order", href: orderUrl }, withRider: false,
    },
  };
  const { subject, headline, line, extra, button, withRider } = copy[kind];
  return {
    subject,
    html: renderEmailLayout({
      preheader: line, eyebrow: `Order #${id}`, headline,
      content: [emailParagraph(line), withRider ? riderPanel : "", extra ? note(escapeHtml(extra)) : ""].join("\n"),
      button,
    }),
    text: [line, ...(withRider && rider.length ? ["", ...rider] : []), ...(extra ? ["", extra] : []), "", ...(withRider ? trackText : []), `View Order: ${orderUrl}`].join("\n"),
  };
}

/** The saved booking an email is about, with the rider as Lalamove last reported them. */
export async function loadDeliveryEmailBooking(db: ReturnType<typeof getDatabase>, occurrence: string): Promise<DeliveryEmailBooking | null> {
  const [row] = await db.select().from(orderLalamoveBookings).where(eq(orderLalamoveBookings.id, bookingIdOf(occurrence)));
  if (!row) return null;
  return {
    orderId: row.orderId, bookingId: row.id, riderName: row.driverName, riderPlate: row.driverPlate,
    riderPhone: row.driverPhone?.replace(/^\+63/, "0") ?? null, shareLink: row.shareLink,
  };
}

export async function sendDeliveryEmail(kind: DeliveryEmailKind, recipient: string, booking: DeliveryEmailBooking, email?: { id: string }) {
  const { transport, sender } = createBrevoTransport();
  const message = renderDeliveryEmail(kind, booking, viewOrderUrl(booking.orderId));
  const info = await transport.sendMail({ from: sender, to: recipient, ...message, ...stableMessageId(sender, email) });
  return typeof info?.messageId === "string" ? { messageId: info.messageId } : {};
}
