import { randomUUID } from "node:crypto";

import { and, desc, eq, isNull } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import type { LalamoveClient } from "@/lib/couriers/lalamove";
import {
  customerNotifications, customers, failedDeliveries, orderCancellations, orderCancelRequests, orderDeliveryAddresses,
  orderLalamoveBookings, orderLines, orders, stockOutbox,
} from "@/lib/db/schema";
import { phones } from "@/lib/site/store-info";
import type { DeliveryEmailKind } from "@/lib/email/delivery-emails";
import { courierBooking } from "@/lib/validators/courier";

import { STORE_PICKUP_POINT, serviceTypeFor } from "./delivery-quote";
import { LALAMOVE_FAILED_MESSAGE, LALAMOVE_FAILED_REASON, isUnreachable, openFailedDeliveryCancellation } from "./lalamove-failure";
import { LALAMOVE, orderTarget, queueAudit } from "../audit/record";
import { roadRoute, routePoints, type RoadRoute, type RoutePoint } from "../couriers/route";

type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/** Lalamove statuses after which a booking is over and a new one may be made. */
const ENDED = new Set(["CANCELED", "REJECTED", "EXPIRED"]);
/** Statuses a booking never leaves for a live one: a slower, older read cannot bring it back. */
const FINAL = new Set([...ENDED, "COMPLETED"]);
/** The last known statuses before the rider picks the goods up; only from these does "no rider" send the Order back. */
const BEFORE_PICKUP = new Set(["ASSIGNING_DRIVER", "ON_GOING"]);

export class LalamoveBookingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LalamoveBookingError";
  }
}

export type BookingResult = {
  lalamoveOrderId: string;
  status: string;
  shareLink: string | null;
  priceInCentavos: number;
  /** What the Customer saw at checkout; the shop absorbs any difference. */
  checkoutQuoteInCentavos: number | null;
  replayed: boolean;
};

const STORE_PHONE = phones.find((phone) => phone.label === "Store")?.number ?? phones[0].number;

/**
 * Staff book a Lalamove rider for a packed Delivery Order: a fresh quote (checkout quotes expire after minutes), then the
 * booking. The Order row is locked meanwhile, so two clicks never book two riders; an Order with a live booking gets that
 * booking back. Booking is an outside effect, so CREOMS waits for this answer and never shows it optimistically.
 * A dispatched Order with a failed delivery books again only for an attempt recorded before 2026-12-07 with a rebook next step;
 * since then every failure is cancelled and refunded. The new booking then replaces the failed run's link and closes it.
 */
export async function bookLalamove(db: Db, client: LalamoveClient, orderId: number, staff: { staffId: string; staffName: string }): Promise<BookingResult> {
  return db.transaction(async (transaction) => {
    const [order] = await transaction.select().from(orders).where(eq(orders.id, orderId)).for("update");
    if (!order) throw new LalamoveBookingError("Order was not found.");
    if (order.fulfillmentMethod !== "delivery") throw new LalamoveBookingError("A Pickup Order has no courier.");

    const [live] = await transaction.select().from(orderLalamoveBookings)
      .where(eq(orderLalamoveBookings.orderId, orderId)).orderBy(desc(orderLalamoveBookings.createdAt)).limit(1);
    const attempts = await transaction.select().from(failedDeliveries).where(eq(failedDeliveries.orderId, orderId)).orderBy(failedDeliveries.createdAt);
    // A booking Lalamove could not deliver is over too, though Lalamove may still call it PICKED_UP.
    const failedBooking = live && attempts.some((attempt) => attempt.lalamoveBookingId === live.id);
    if (live && !ENDED.has(live.status) && !failedBooking) {
      return {
        lalamoveOrderId: live.id, status: live.status, shareLink: live.shareLink, priceInCentavos: live.priceInCentavos,
        checkoutQuoteInCentavos: order.lalamoveQuoteInCentavos, replayed: true,
      };
    }
    if (!["preparing", "dispatched"].includes(order.status)) throw new LalamoveBookingError("Pack the Order before booking a rider.");
    // After a failed delivery, only an older attempt set to be rebooked books again.
    const open = attempts.findLast((attempt) => !attempt.rebookedAt);
    if (order.status === "dispatched" && open) {
      if (open.disposition || open.nextStep !== "rebook") {
        throw new LalamoveBookingError("This failed delivery is being cancelled and refunded, so it isn't booked again.");
      }
    }

    const { quote, customer, serviceType } = await quoteForOrder(transaction, client, orderId);
    let booking = await client.placeOrder({
      quote,
      sender: { name: "Bren Raphael's", phone: STORE_PHONE },
      recipient: { name: customer?.name ?? "Customer", phone: customer?.phone || STORE_PHONE, remarks: `Order #${orderId}` },
      orderReference: `order-${orderId}`,
    });
    if (!booking.shareLink) booking = await client.getOrder(booking.orderId).catch(() => booking);

    await transaction.insert(orderLalamoveBookings).values({
      id: booking.orderId, orderId, status: booking.status, shareLink: booking.shareLink, priceInCentavos: booking.priceInCentavos,
      driverId: booking.driverId, bookedById: staff.staffId, bookedByName: staff.staffName, serviceType,
    });
    if (order.status === "dispatched" && open && booking.shareLink) {
      // The rebook replaces the failed run: the new link, no rider until Lalamove assigns one.
      const courier = { name: "Lalamove" as const, trackingUrl: booking.shareLink };
      await transaction.update(orders).set({ courier: "Lalamove", courierTrackingUrl: booking.shareLink, riderName: null, riderPlate: null, riderPhone: null })
        .where(eq(orders.id, orderId));
      await transaction.update(failedDeliveries).set({ rebookedAt: new Date(), courier }).where(eq(failedDeliveries.id, open.id));
      const [email] = await transaction.select({ email: customers.email }).from(customers).where(eq(customers.id, order.customerId));
      if (email?.email) {
        await transaction.insert(stockOutbox).values({ key: `delivery.rebooked:${open.id}:email`, kind: "email", payload: {
          to: email.email, title: `Order #${orderId}: delivery update`,
          body: `We booked a new Lalamove rider for your order. Track your delivery: ${booking.shareLink}`,
        } }).onConflictDoNothing();
      }
    }
    return {
      lalamoveOrderId: booking.orderId, status: booking.status, shareLink: booking.shareLink, priceInCentavos: booking.priceInCentavos,
      checkoutQuoteInCentavos: order.lalamoveQuoteInCentavos, replayed: false,
    };
  });
}

/** A fresh Lalamove quote from the shop to the Order's delivery pin, sized for its items. */
export async function quoteForOrder(transaction: Pick<Db, "select">, client: LalamoveClient, orderId: number) {
  const [address] = await transaction.select().from(orderDeliveryAddresses).where(eq(orderDeliveryAddresses.orderId, orderId));
  if (!address || address.latitude === null || address.longitude === null) {
    throw new LalamoveBookingError("This Order has no delivery pin. Book it in the Lalamove app and paste the link instead.");
  }
  const [order] = await transaction.select({ customerId: orders.customerId }).from(orders).where(eq(orders.id, orderId));
  const [customer] = await transaction.select({ name: customers.fullName, phone: customers.contactNumber }).from(customers)
    .where(eq(customers.id, order.customerId));
  const lines = await transaction.select({ quantity: orderLines.quantity }).from(orderLines).where(eq(orderLines.orderId, orderId));
  const quantity = lines.reduce((sum, line) => sum + line.quantity, 0);
  const addressText = [address.street, address.barangay, address.city, address.province].join(", ");
  const serviceType = serviceTypeFor(quantity);
  const quote = await client.quote(STORE_PICKUP_POINT, { lat: address.latitude, lng: address.longitude, address: addressText }, serviceType);
  return { quote, customer, serviceType };
}

export type LalamoveEventOutcome =
  | { kind: "ignored"; reason: string }
  | {
    kind: "updated"; orderId: number; riderChanged: boolean; delivered: boolean; released: boolean; failed?: boolean;
    /** The Customer's delivery emails this event calls for, each sent once per occurrence. */
    notices?: DeliveryNotice[];
  };

/** One delivery email to send: its kind and occurrence (the booking, or the booking and the rider). */
export type DeliveryNotice = { kind: DeliveryEmailKind; occurrence: string };

/** Why a COMPLETED booking may still leave the Order for Staff to mark delivered. */
async function blocksCourierDelivery(transaction: Pick<Db, "select">, orderId: number, bookingId: string): Promise<boolean> {
  const [latest] = await transaction.select({ id: orderLalamoveBookings.id }).from(orderLalamoveBookings)
    .where(eq(orderLalamoveBookings.orderId, orderId)).orderBy(desc(orderLalamoveBookings.createdAt)).limit(1);
  if (latest?.id !== bookingId) return true;
  const [waiting] = await transaction.select({ id: orderCancelRequests.id }).from(orderCancelRequests)
    .where(and(eq(orderCancelRequests.orderId, orderId), eq(orderCancelRequests.status, "waiting")));
  if (waiting) return true;
  const cancellations = await transaction.select({ status: orderCancellations.status, approval: orderCancellations.approvalStatus })
    .from(orderCancellations).where(eq(orderCancellations.orderId, orderId));
  // An approved cancellation not yet settled blocks too (epic-crms#914): its booking may have been cancelled on purpose.
  if (cancellations.some((row) => row.status !== "cancelled" && row.approval !== "declined" || row.status === "settling")) return true;
  const failed = await transaction.select().from(failedDeliveries).where(eq(failedDeliveries.orderId, orderId));
  return failed.some((attempt) => attempt.disposition || !attempt.rebookedAt);
}

/**
 * Records Lalamove's "unable to deliver" as the Order's failed delivery, once per booking. Nothing is recorded when the
 * booking is not the Order's latest, or Staff already recorded a failed delivery that is still open. Returns true when
 * this call recorded it.
 */
async function recordLalamoveFailure(transaction: Db, orderId: number, bookingId: string, failedAt: Date | null): Promise<boolean> {
  const [latest] = await transaction.select({ id: orderLalamoveBookings.id }).from(orderLalamoveBookings)
    .where(eq(orderLalamoveBookings.orderId, orderId)).orderBy(desc(orderLalamoveBookings.createdAt)).limit(1);
  if (latest?.id !== bookingId) return false;
  const [open] = await transaction.select({ id: failedDeliveries.id }).from(failedDeliveries)
    .where(and(eq(failedDeliveries.orderId, orderId), isNull(failedDeliveries.rebookedAt))).limit(1);
  if (open) return false;
  const [recorded] = await transaction.insert(failedDeliveries).values({
    id: randomUUID(), orderId, reason: LALAMOVE_FAILED_REASON, nextStep: "request-cancellation", customerMessage: LALAMOVE_FAILED_MESSAGE,
    staffId: "lalamove", staffName: "Lalamove", source: "lalamove", lalamoveBookingId: bookingId, ...(failedAt ? { createdAt: failedAt } : {}),
  }).onConflictDoNothing().returning({ id: failedDeliveries.id });
  if (!recorded) return false;
  // An unreachable Customer keeps the payment: no cancellation until they ask (owner's decision, 2026-12-07). Any other
  // reason would go straight to Approvals; an Order has one cancellation at most, so a replay never opens a second.
  if (!isUnreachable(LALAMOVE_FAILED_REASON)) {
    await openFailedDeliveryCancellation(transaction, {
      id: randomUUID(), orderId, reason: LALAMOVE_FAILED_REASON, actor: { type: "courier", id: "lalamove", name: "Lalamove" },
    });
  }
  const [order] = await transaction.select({ customerId: orders.customerId }).from(orders).where(eq(orders.id, orderId));
  await transaction.insert(customerNotifications).values({
    idempotencyKey: `order.delivery-failed:${bookingId}`, orderId, customerId: order.customerId, type: "order.delivery-failed",
    title: `We couldn't deliver Order #${orderId}`, body: LALAMOVE_FAILED_MESSAGE, link: `/profile/orders?order=${orderId}`,
  }).onConflictDoNothing();
  await queueAudit(transaction as never, {
    // A courier status change, told apart by `unableToDeliver`; the failed delivery's own id names it in CREOMS.
    action: "delivery.status_changed", outcome: "success", actor: LALAMOVE, target: orderTarget(orderId),
    description: `Lalamove could not deliver booking ${bookingId} for Order #${orderId}: ${LALAMOVE_FAILED_REASON}.`,
    customer_description: `We couldn't deliver Order #${orderId}.`,
    metadata: { bookingId, failedDeliveryId: recorded.id, unableToDeliver: true },
    idempotency_key: `lalamove:${bookingId}:unable-to-deliver`,
  });
  return true;
}

/** A rider's average speed when the road route has no driving time: about 20 km/h in Metro Manila traffic. */
const FALLBACK_METERS_PER_SECOND = 20_000 / 3600;

/**
 * The estimated arrival at pickup (epic-crms#920): the pickup time plus the driving time of the road route from the shop
 * to the Customer's pin, or of Lalamove's distance at {@link FALLBACK_METERS_PER_SECOND}. Lalamove's API reports no arrival
 * time of its own. Null when neither is known, so the "past the estimated arrival" check skips the delivery.
 */
export async function estimateArrival(
  booking: { stops?: { lat: number | null; lng: number | null }[]; distanceMeters?: number | null },
  pickedUpAt: Date,
  route: (points: RoutePoint[]) => Promise<RoadRoute | null> = roadRoute,
): Promise<Date | null> {
  const points = (booking.stops ?? []).filter((stop): stop is RoutePoint => stop.lat !== null && stop.lng !== null);
  const seconds = (points.length >= 2 ? (await route([points[0], points.at(-1)!]).catch(() => null))?.durationSeconds : null)
    ?? (booking.distanceMeters ? booking.distanceMeters / FALLBACK_METERS_PER_SECOND : null);
  return seconds ? new Date(pickedUpAt.getTime() + Math.round(seconds) * 1000) : null;
}

/**
 * Applies a Lalamove webhook by reading the booking back from Lalamove, never trusting the body. The rider's name, plate and
 * phone fill the Order's courier details (Staff-only) while it is dispatched with Lalamove.
 *
 * A COMPLETED booking marks the dispatched Order delivered by Lalamove (owner's decision, 2026-11-30), with Lalamove's
 * proof-of-delivery photo in place of a Staff photo. It is applied once: replayed webhooks find the Order delivered already.
 * A Cash on Delivery Order's cash stays for Staff to record. An Order with an open failed delivery, a cancellation, or a
 * newer booking is left for Staff.
 */
export async function applyLalamoveEvent(
  db: Db, client: LalamoveClient, lalamoveOrderId: string,
  options: { route: (points: RoutePoint[]) => Promise<RoadRoute | null> } = { route: roadRoute },
): Promise<LalamoveEventOutcome> {
  const [saved] = await db.select().from(orderLalamoveBookings).where(eq(orderLalamoveBookings.id, lalamoveOrderId));
  if (!saved) return { kind: "ignored", reason: "not one of our bookings" };

  const booking = await client.getOrder(lalamoveOrderId);
  const driver = booking.driverId ? await client.getDriver(lalamoveOrderId, booking.driverId).catch(() => null) : null;
  const completed = booking.status === "COMPLETED";
  const dropOff = booking.stops?.at(-1)?.pod ?? null;
  const completedAt = completed ? (saved.completedAt ?? dropOff?.deliveredAt ?? new Date()) : saved.completedAt;
  // The first PICKED_UP starts the clock for "past the estimated arrival"; worked out once, outside the lock.
  const pickedUpAt = saved.pickedUpAt ?? (booking.status === "PICKED_UP" ? new Date() : null);
  const estimatedArrivalAt = saved.pickedUpAt || !pickedUpAt ? saved.estimatedArrivalAt : await estimateArrival(booking, pickedUpAt, options.route);

  return db.transaction(async (transaction) => {
    // Re-read under a lock: two webhooks for the same booking apply one after the other, each against the other's result.
    const [current] = await transaction.select().from(orderLalamoveBookings).where(eq(orderLalamoveBookings.id, lalamoveOrderId)).for("update");
    const status = current.status === "COMPLETED" || (FINAL.has(current.status) && !FINAL.has(booking.status)) ? current.status : booking.status;
    await transaction.update(orderLalamoveBookings).set({
      status,
      shareLink: booking.shareLink ?? saved.shareLink,
      driverId: booking.driverId,
      ...(driver ? { driverName: driver.name, driverPlate: driver.plate, driverPhone: driver.phone } : {}),
      ...(dropOff?.image ? { podImageUrl: dropOff.image } : {}),
      ...(!current.pickedUpAt && pickedUpAt ? { pickedUpAt, estimatedArrivalAt } : {}),
      completedAt,
      updatedAt: new Date(),
    }).where(eq(orderLalamoveBookings.id, lalamoveOrderId));
    // #841: each status Lalamove reports once, under Lalamove. The Order turning delivered is recorded by CREOMS
    // (order.delivered_by_courier); the rider's phone and the photo never go into the log.
    if (status !== current.status) {
      await queueAudit(transaction as never, {
        action: "delivery.status_changed", outcome: "success", actor: LALAMOVE, target: orderTarget(saved.orderId),
        description: `Lalamove reported booking ${lalamoveOrderId} for Order #${saved.orderId} as ${status} (was ${current.status}).`,
        customer_description: `Your delivery for Order #${saved.orderId} is now ${status.replaceAll("_", " ").toLowerCase()}.`,
        metadata: { bookingId: lalamoveOrderId, from: current.status, to: status },
        idempotency_key: `lalamove:${lalamoveOrderId}:${status}`,
      });
    }

    const [order] = await transaction.select().from(orders)
      .where(and(eq(orders.id, saved.orderId), eq(orders.status, "dispatched"), eq(orders.courier, "Lalamove"))).for("update");
    if (!order) return { kind: "updated", orderId: saved.orderId, riderChanged: false, delivered: false, released: false } as const;

    let changed = false;
    if (driver) {
      // Each rider field is kept only if it passes the same rules as one Staff type in.
      const valid = (field: "riderName" | "riderPlate" | "riderPhone", value: string | null) => {
        if (!value) return null;
        const parsed = courierBooking.safeParse({ name: "Lalamove", [field]: value });
        return parsed.success ? (parsed.data[field] ?? null) : null;
      };
      const rider = {
        riderName: valid("riderName", driver.name),
        riderPlate: valid("riderPlate", driver.plate),
        riderPhone: valid("riderPhone", driver.phone?.replace(/^\+63/, "0") ?? null),
      };
      changed = rider.riderName !== order.riderName || rider.riderPlate !== order.riderPlate || rider.riderPhone !== order.riderPhone;
      if (changed || (!order.courierTrackingUrl && booking.shareLink)) {
        await transaction.update(orders).set({
          ...rider,
          ...(!order.courierTrackingUrl && booking.shareLink ? { courierTrackingUrl: booking.shareLink } : {}),
        }).where(eq(orders.id, order.id));
      }
    }

    // Unable to deliver (owner's decision, 2026-12-06): the rider picked the goods up but could not hand them over. Lalamove
    // keeps the booking PICKED_UP and marks the drop-off's proof FAILED; an end after pickup means the same. The Order stays
    // dispatched with a failed delivery from Lalamove, and its cancellation with refund waits for a Manager (2026-12-07).
    if (dropOff?.status === "FAILED" || (ENDED.has(status) && current.status === "PICKED_UP")) {
      const failed = await recordLalamoveFailure(transaction, order.id, lalamoveOrderId, dropOff?.failedAt ?? null);
      const notices: DeliveryNotice[] = failed ? [{ kind: "delivery-failed", occurrence: lalamoveOrderId }] : [];
      return { kind: "updated", orderId: order.id, riderChanged: changed, delivered: false, released: false, failed, notices } as const;
    }

    // A rider accepting, and the rider picking the goods up, each email the Customer with the rider's details (no phone).
    const notices: DeliveryNotice[] = [];
    if (status === "PICKED_UP" && current.status !== "PICKED_UP") notices.push({ kind: "picked-up", occurrence: lalamoveOrderId });
    else if (driver && booking.driverId && booking.driverId !== current.driverId && !FINAL.has(status)) {
      notices.push({ kind: "rider-assigned", occurrence: `${lalamoveOrderId}.${booking.driverId}` });
    }

    // No rider (owner's decision, 2026-12-06): a booking that ends before pickup leaves the goods in the shop, so the Order
    // goes back to preparing for Staff to book again or hand to a manual courier. Once only, and never after a pickup.
    if (ENDED.has(status) && BEFORE_PICKUP.has(current.status) && !current.noRiderAt
      && !await blocksCourierDelivery(transaction, order.id, lalamoveOrderId)) {
      const [released] = await transaction.update(orders)
        .set({ status: "preparing", courier: null, courierTrackingUrl: null, riderName: null, riderPlate: null, riderPhone: null })
        .where(and(eq(orders.id, order.id), eq(orders.status, "dispatched"))).returning({ id: orders.id });
      if (released) {
        await transaction.update(orderLalamoveBookings).set({ noRiderAt: new Date() }).where(eq(orderLalamoveBookings.id, lalamoveOrderId));
        await queueAudit(transaction as never, {
          // The audit-logs service lists its Actions; this is a courier status change, told apart by `noRider`.
          action: "delivery.status_changed", outcome: "success", actor: LALAMOVE, target: orderTarget(order.id),
          description: `Lalamove found no rider for booking ${lalamoveOrderId} (${status}); Order #${order.id} is back in Preparing.`,
          metadata: { bookingId: lalamoveOrderId, status, noRider: true },
          idempotency_key: `lalamove:${lalamoveOrderId}:no-rider`,
        });
      }
      // No Customer email here (epic-crms#920): a rider cancelling, a rejected booking or no rider found emails the Customer
      // only once it becomes late (the late check's Delayed email) or a failed delivery. The team is alerted.
      return { kind: "updated", orderId: order.id, riderChanged: changed, delivered: false, released: Boolean(released), notices: [] } as const;
    }

    if (!completed || await blocksCourierDelivery(transaction, order.id, lalamoveOrderId)) {
      return { kind: "updated", orderId: order.id, riderChanged: changed, delivered: false, released: false, notices } as const;
    }
    const [delivered] = await transaction.update(orders).set({ status: "delivered", deliveredAt: completedAt ?? new Date() })
      .where(and(eq(orders.id, order.id), eq(orders.status, "dispatched"))).returning({ id: orders.id, customerId: orders.customerId });
    if (delivered) {
      await transaction.insert(customerNotifications).values({
        idempotencyKey: `order.delivered:${delivered.id}`,
        orderId: delivered.id,
        customerId: delivered.customerId,
        type: "order.delivered",
        title: `Your Order #${delivered.id} was delivered`,
        body: "Your Order was delivered. Your Refund window is 24 hours from delivery to request a refund. Marking the Order received closes the window early.",
        link: `/profile/orders?order=${delivered.id}`,
      }).onConflictDoNothing();
    }
    return { kind: "updated", orderId: order.id, riderChanged: changed, delivered: Boolean(delivered), released: false } as const;
  });
}

export type LalamoveDetails = {
  lalamoveOrderId: string;
  status: string;
  shareLink: string | null;
  priceInCentavos: number;
  checkoutQuoteInCentavos: number | null;
  price: { base: number | null; extraMileage: number | null; surcharge: number | null; total: number } | null;
  distanceMeters: number | null;
  stops: { lat: number | null; lng: number | null; address: string | null; pod: { status: string; image: string | null; deliveredAt: string | null; failedAt: string | null } | null }[];
  rider: {
    name: string | null; phone: string | null; plate: string | null; photo: string | null;
    location: { lat: number; lng: number; updatedAt: string | null } | null;
  } | null;
  podImageUrl: string | null;
  bookedByName: string;
  bookedAt: string;
  updatedAt: string;
  completedAt: string | null;
  /** False when Lalamove could not be reached: only what the shop saved is shown. */
  live: boolean;
  /** The road route to draw (fjdvm/epic-crms#842); null when the stops have no coordinates. */
  route: RoadRoute | null;
};

/**
 * Read-only: the Order's latest Lalamove booking with what Lalamove reports now (stops, price, proof of delivery, the
 * rider and their last position). Lalamove sends no location events, so CREOMS asks for this when a person opens or
 * refreshes the Delivery page. Null when the Order was never booked through the app.
 */
export async function lalamoveDetails(
  db: Db, client: LalamoveClient | null, orderId: number,
  options: { route: (points: RoutePoint[]) => Promise<RoadRoute | null> } = { route: roadRoute },
): Promise<LalamoveDetails | null> {
  const [saved] = await db.select().from(orderLalamoveBookings)
    .where(eq(orderLalamoveBookings.orderId, orderId)).orderBy(desc(orderLalamoveBookings.createdAt)).limit(1);
  if (!saved) return null;
  const [order] = await db.select({ quote: orders.lalamoveQuoteInCentavos }).from(orders).where(eq(orders.id, orderId));
  const stored: LalamoveDetails = {
    lalamoveOrderId: saved.id, status: saved.status, shareLink: saved.shareLink, priceInCentavos: saved.priceInCentavos,
    checkoutQuoteInCentavos: order?.quote ?? null, price: null, distanceMeters: null, stops: [],
    rider: saved.driverName || saved.driverPlate || saved.driverPhone
      ? { name: saved.driverName, phone: saved.driverPhone, plate: saved.driverPlate, photo: null, location: null } : null,
    podImageUrl: saved.podImageUrl, bookedByName: saved.bookedByName, bookedAt: saved.createdAt.toISOString(),
    updatedAt: saved.updatedAt.toISOString(), completedAt: saved.completedAt?.toISOString() ?? null, live: false, route: null,
  };
  if (!client) return stored;
  try {
    const booking = await client.getOrder(saved.id);
    const driver = booking.driverId ? await client.getDriver(saved.id, booking.driverId).catch(() => null) : null;
    const riderAt = driver?.location ? { lat: driver.location.lat, lng: driver.location.lng } : null;
    const route = await options.route(routePoints(booking.status, booking.stops ?? [], riderAt));
    return {
      ...stored,
      route,
      status: booking.status,
      shareLink: booking.shareLink ?? saved.shareLink,
      priceInCentavos: booking.priceInCentavos,
      price: booking.price ?? null,
      distanceMeters: booking.distanceMeters ?? null,
      stops: (booking.stops ?? []).map((stop) => ({
        ...stop, pod: stop.pod ? { ...stop.pod, deliveredAt: stop.pod.deliveredAt?.toISOString() ?? null, failedAt: stop.pod.failedAt?.toISOString() ?? null } : null,
      })),
      rider: driver ? {
        name: driver.name, phone: driver.phone, plate: driver.plate, photo: driver.photo ?? null,
        location: driver.location ? { ...driver.location, updatedAt: driver.location.updatedAt?.toISOString() ?? null } : null,
      } : stored.rider,
      podImageUrl: booking.stops?.at(-1)?.pod?.image ?? saved.podImageUrl,
      live: true,
    };
  } catch (error) {
    console.error("Lalamove details could not be read; showing the saved booking", error);
    return stored;
  }
}
