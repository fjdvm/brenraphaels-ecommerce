import { eq } from "drizzle-orm";

import type { getDatabase } from "../db";
import { orderLalamoveBookings } from "../db/schema";
import { LALAMOVE_FAILED_MESSAGE } from "../orders/lalamove-failure";
import { phones } from "../site/store-info";
import { createBrevoTransport } from "./brevo-transport";
import { emailNote as note, emailPanel as panel, emailParagraph, escapeHtml, renderEmailLayout } from "./layout";
import { viewOrderUrl } from "./order-pickup-confirmed-email";
import { stableMessageId } from "./stable-message-id";

/**
 * The Lalamove delivery emails to the Customer (owner's decision, 2026-12-06; epic-crms#920). Each is sent once per booking
 * (`occurrence` is the booking id; for a rider, the booking and the rider), so a second rider emails again. The rider's
 * name, vehicle and plate go to the Customer, never the rider's phone: the Customer calls through Lalamove's tracking page.
 * There is no email for "searching for a rider": a rider cancelling, a rejected booking or no rider found emails the
 * Customer only once it becomes Delayed (`delivery-delayed`, from the late check, once per delivery) or a failed delivery.
 */
export const DELIVERY_EMAIL_KINDS = ["rider-assigned", "picked-up", "delivery-delayed", "delivery-failed"] as const;
export type DeliveryEmailKind = (typeof DELIVERY_EMAIL_KINDS)[number];

export type DeliveryEmailBooking = {
  orderId: number;
  bookingId: string;
  riderName: string | null;
  riderPlate: string | null;
  /** Lalamove's vehicle type for the booking, such as MOTORCYCLE; null for a booking made before it was saved. */
  vehicle: string | null;
  shareLink: string | null;
  /** Why the late check marked the delivery late; null when it is not late. */
  lateReason: "no-pickup" | "past-eta" | null;
};

const STORE_PHONE = phones.find((phone) => phone.label === "Store")?.number ?? phones[0].number;

/** "MOTORCYCLE" → "Motorcycle", "SEDAN_INTERCITY" → "Sedan intercity". */
export function vehicleLabel(serviceType: string): string {
  const words = serviceType.toLowerCase().replaceAll("_", " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

type Rendered = { subject: string; html: string; text: string };

/** The booking id an occurrence names: `<bookingId>` or `<bookingId>.<driverId>`. */
export function bookingIdOf(occurrence: string): string {
  return occurrence.split(".")[0];
}

function riderLines(booking: DeliveryEmailBooking): string[] {
  return [
    booking.riderName ? `Rider: ${booking.riderName}` : null,
    booking.vehicle ? `Vehicle: ${vehicleLabel(booking.vehicle)}` : null,
    booking.riderPlate ? `Plate number: ${booking.riderPlate}` : null,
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
      extra: "To reach your rider, use Lalamove's tracking page.",
      button: track, withRider: true,
    },
    "picked-up": {
      subject: `Order #${id} was picked up by your rider`,
      headline: "Your order is with the rider",
      line: `Your rider picked up Order #${id} and is on the way to you. Please keep your phone close so the rider can reach you.`,
      button: track, withRider: true,
    },
    // The late check (epic-crms#920): no rider or no pickup in time, or past the estimated arrival. Once per delivery.
    "delivery-delayed": {
      subject: `Order #${id} is running late`,
      headline: "Your delivery is running late",
      line: booking.lateReason === "past-eta"
        ? `Your rider is taking longer than expected to bring Order #${id} to you. It's still on the way.`
        : `Order #${id} hasn't been picked up by a Lalamove rider yet, so it's still safe with us at the shop. We're getting it on its way.`,
      extra: `You don't need to do anything. If you have questions, call us at ${STORE_PHONE}.`,
      button: booking.lateReason === "past-eta" ? track : { label: "View Order", href: orderUrl }, withRider: false,
    },
    "delivery-failed": {
      subject: `We couldn't deliver Order #${id}`,
      headline: "We couldn't deliver your order",
      line: LALAMOVE_FAILED_MESSAGE,
      extra: `There's nothing you need to do. We'll email you once your refund is on its way. If you have questions, call us at ${STORE_PHONE}.`,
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
    text: [line, ...(withRider && rider.length ? ["", ...rider] : []), ...(extra ? ["", extra] : []), "", ...(withRider || button === track ? trackText : []), `View Order: ${orderUrl}`].join("\n"),
  };
}

/** The saved booking an email is about, with the rider as Lalamove last reported them. */
export async function loadDeliveryEmailBooking(db: ReturnType<typeof getDatabase>, occurrence: string): Promise<DeliveryEmailBooking | null> {
  const [row] = await db.select().from(orderLalamoveBookings).where(eq(orderLalamoveBookings.id, bookingIdOf(occurrence)));
  if (!row) return null;
  return {
    orderId: row.orderId, bookingId: row.id, riderName: row.driverName, riderPlate: row.driverPlate,
    vehicle: row.serviceType, shareLink: row.shareLink, lateReason: row.lateReason,
  };
}

export async function sendDeliveryEmail(kind: DeliveryEmailKind, recipient: string, booking: DeliveryEmailBooking, email?: { id: string }) {
  const { transport, sender } = createBrevoTransport();
  const message = renderDeliveryEmail(kind, booking, viewOrderUrl(booking.orderId));
  const info = await transport.sendMail({ from: sender, to: recipient, ...message, ...stableMessageId(sender, email) });
  return typeof info?.messageId === "string" ? { messageId: info.messageId } : {};
}
