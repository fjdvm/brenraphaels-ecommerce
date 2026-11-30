import { and, desc, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import type { LalamoveClient } from "@/lib/couriers/lalamove";
import { customers, orderDeliveryAddresses, orderLalamoveBookings, orderLines, orders } from "@/lib/db/schema";
import { phones } from "@/lib/site/store-info";
import { courierBooking } from "@/lib/validators/courier";

import { STORE_PICKUP_POINT, serviceTypeFor } from "./delivery-quote";

type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/** Lalamove statuses after which a booking is over and a new one may be made. */
const ENDED = new Set(["CANCELED", "REJECTED", "EXPIRED"]);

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
 */
export async function bookLalamove(db: Db, client: LalamoveClient, orderId: number, staff: { staffId: string; staffName: string }): Promise<BookingResult> {
  return db.transaction(async (transaction) => {
    const [order] = await transaction.select().from(orders).where(eq(orders.id, orderId)).for("update");
    if (!order) throw new LalamoveBookingError("Order was not found.");
    if (order.fulfillmentMethod !== "delivery") throw new LalamoveBookingError("A Pickup Order has no courier.");

    const [live] = await transaction.select().from(orderLalamoveBookings)
      .where(eq(orderLalamoveBookings.orderId, orderId)).orderBy(desc(orderLalamoveBookings.createdAt)).limit(1);
    if (live && !ENDED.has(live.status)) {
      return {
        lalamoveOrderId: live.id, status: live.status, shareLink: live.shareLink, priceInCentavos: live.priceInCentavos,
        checkoutQuoteInCentavos: order.lalamoveQuoteInCentavos, replayed: true,
      };
    }
    if (!["preparing", "dispatched"].includes(order.status)) throw new LalamoveBookingError("Pack the Order before booking a rider.");

    const [address] = await transaction.select().from(orderDeliveryAddresses).where(eq(orderDeliveryAddresses.orderId, orderId));
    if (!address || address.latitude === null || address.longitude === null) {
      throw new LalamoveBookingError("This Order has no delivery pin. Book it in the Lalamove app and paste the link instead.");
    }
    const [customer] = await transaction.select({ name: customers.fullName, phone: customers.contactNumber }).from(customers)
      .where(eq(customers.id, order.customerId));
    const lines = await transaction.select({ quantity: orderLines.quantity }).from(orderLines).where(eq(orderLines.orderId, orderId));
    const quantity = lines.reduce((sum, line) => sum + line.quantity, 0);

    const addressText = [address.street, address.barangay, address.city, address.province].join(", ");
    const quote = await client.quote(STORE_PICKUP_POINT, { lat: address.latitude, lng: address.longitude, address: addressText }, serviceTypeFor(quantity));
    let booking = await client.placeOrder({
      quote,
      sender: { name: "Bren Raphael's", phone: STORE_PHONE },
      recipient: { name: customer?.name ?? "Customer", phone: customer?.phone || STORE_PHONE, remarks: `Order #${orderId}` },
      orderReference: `order-${orderId}`,
    });
    if (!booking.shareLink) booking = await client.getOrder(booking.orderId).catch(() => booking);

    await transaction.insert(orderLalamoveBookings).values({
      id: booking.orderId, orderId, status: booking.status, shareLink: booking.shareLink, priceInCentavos: booking.priceInCentavos,
      driverId: booking.driverId, bookedById: staff.staffId, bookedByName: staff.staffName,
    });
    return {
      lalamoveOrderId: booking.orderId, status: booking.status, shareLink: booking.shareLink, priceInCentavos: booking.priceInCentavos,
      checkoutQuoteInCentavos: order.lalamoveQuoteInCentavos, replayed: false,
    };
  });
}

export type LalamoveEventOutcome = { kind: "ignored"; reason: string } | { kind: "updated"; orderId: number; riderChanged: boolean };

/**
 * Applies a Lalamove webhook by reading the booking back from Lalamove, never trusting the body. The rider's name, plate and
 * phone fill the Order's courier details (Staff-only) while it is dispatched with Lalamove. A COMPLETED booking is only
 * recorded: Staff still mark the Order delivered with the proof photo.
 */
export async function applyLalamoveEvent(db: Db, client: LalamoveClient, lalamoveOrderId: string): Promise<LalamoveEventOutcome> {
  const [saved] = await db.select().from(orderLalamoveBookings).where(eq(orderLalamoveBookings.id, lalamoveOrderId));
  if (!saved) return { kind: "ignored", reason: "not one of our bookings" };

  const booking = await client.getOrder(lalamoveOrderId);
  const driver = booking.driverId ? await client.getDriver(lalamoveOrderId, booking.driverId).catch(() => null) : null;

  return db.transaction(async (transaction) => {
    await transaction.update(orderLalamoveBookings).set({
      status: booking.status,
      shareLink: booking.shareLink ?? saved.shareLink,
      driverId: booking.driverId,
      ...(driver ? { driverName: driver.name, driverPlate: driver.plate, driverPhone: driver.phone } : {}),
      updatedAt: new Date(),
    }).where(eq(orderLalamoveBookings.id, lalamoveOrderId));

    const [order] = await transaction.select().from(orders)
      .where(and(eq(orders.id, saved.orderId), eq(orders.status, "dispatched"), eq(orders.courier, "Lalamove"))).for("update");
    if (!order || !driver) return { kind: "updated", orderId: saved.orderId, riderChanged: false } as const;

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
    const changed = rider.riderName !== order.riderName || rider.riderPlate !== order.riderPlate || rider.riderPhone !== order.riderPhone;
    if (changed || (!order.courierTrackingUrl && booking.shareLink)) {
      await transaction.update(orders).set({
        ...rider,
        ...(!order.courierTrackingUrl && booking.shareLink ? { courierTrackingUrl: booking.shareLink } : {}),
      }).where(eq(orders.id, order.id));
    }
    return { kind: "updated", orderId: order.id, riderChanged: changed } as const;
  });
}
