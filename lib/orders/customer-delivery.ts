import { asc, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { createLalamoveClient, lalamoveConfig, type LalamoveClient } from "../couriers/lalamove";
import { roadRoute, straightRoute, type RoadRoute, type RoutePoint } from "../couriers/route";
import { orderDeliveryAddresses, orderLines, orders } from "../db/schema";
import { storeLocation } from "../site/store-info";
import { createDeliveryReader, embeddableTrackingUrl, type Delivery } from "./deliveries";
import { lalamoveDetails } from "./lalamove-booking";

/**
 * Everything the Customer's Track Order page shows (owner's decision, 2026-12-01, fjdvm/epic-crms#842): where the Order is,
 * who is bringing it (the rider's name, photo, plate and phone), the road route, what is in it and what it cost, and the
 * proof of delivery. Only the Customer's own Order with a courier booking is ever returned. Lalamove is read live when the
 * page opens or the Customer presses Refresh; a manual (Grab or J&T) booking shows what Staff entered.
 */
export type TimelineStep = { key: string; label: string; at: string | null; done: boolean };
export type CustomerDelivery = Delivery & {
  courierStatus: string | null;
  live: boolean;
  /**
   * Lalamove's own live tracking page, shown as the map while the booking is under way (owner's decision, 2026-12-02):
   * Lalamove pushes no rider position, so its page is the real-time view and nothing of ours polls. Null for a manual
   * booking, an ended booking, a delivered Order or a link that is not Lalamove's own https site; the road map shows then.
   */
  liveMapUrl: string | null;
  lines: { product: string; size: string; quantity: number; priceInCentavos: number }[];
  subtotalInCentavos: number;
  deliveryFeeInCentavos: number | null;
  discountInCentavos: number;
  totalInCentavos: number | null;
  paymentMethod: string;
  paid: boolean;
  address: string | null;
  shop: RoutePoint;
  dropOff: RoutePoint | null;
  rider: { name: string | null; phone: string | null; plate: string | null; photo: string | null; location: (RoutePoint & { updatedAt: string | null }) | null } | null;
  route: RoadRoute | null;
  distanceMeters: number | null;
  proofOfDeliveryUrl: string | null;
  timeline: TimelineStep[];
};

type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

const PICKED_UP = new Set(["PICKED_UP", "COMPLETED"]);
const ENDED = new Set(["COMPLETED", "CANCELED", "CANCELLED", "REJECTED", "EXPIRED"]);
const iso = (value: Date | null | undefined) => value ? value.toISOString() : null;

export async function customerDeliveryDetails(
  db: Db, customerId: string, orderId: number,
  dependencies: { lalamove?: LalamoveClient | null; route?: (points: RoutePoint[]) => Promise<RoadRoute | null> } = {},
): Promise<CustomerDelivery | null> {
  const delivery = await createDeliveryReader(db).getForCustomer(customerId, orderId);
  if (!delivery) return null;
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
  const lines = await db.select().from(orderLines).where(eq(orderLines.orderId, orderId)).orderBy(asc(orderLines.id));
  const [address] = await db.select().from(orderDeliveryAddresses).where(eq(orderDeliveryAddresses.orderId, orderId));
  const route = dependencies.route ?? roadRoute;
  const client = dependencies.lalamove !== undefined ? dependencies.lalamove : (() => { const config = lalamoveConfig(); return config ? createLalamoveClient(config) : null; })();
  const booking = delivery.courier === "Lalamove" ? await lalamoveDetails(db, client, orderId, { route }).catch(() => null) : null;

  const dropOff = address?.latitude != null && address.longitude != null ? { lat: address.latitude, lng: address.longitude } : null;
  const pickupStop = booking?.stops[0];
  const shop = pickupStop?.lat != null && pickupStop.lng != null ? { lat: pickupStop.lat, lng: pickupStop.lng } : storeLocation;
  const rider = booking?.rider
    ? { ...booking.rider, location: booking.rider.location ? { lat: booking.rider.location.lat, lng: booking.rider.location.lng, updatedAt: booking.rider.location.updatedAt } : null }
    : order.riderName || order.riderPlate || order.riderPhone
      ? { name: order.riderName, phone: order.riderPhone, plate: order.riderPlate, photo: null, location: null }
      : null;
  // A manual booking has no live route: the shop to the drop-off, as an approximate line unless the roads can be read.
  const drawn = booking?.route ?? (dropOff && delivery.status === "dispatched" ? await route([shop, dropOff]).catch(() => straightRoute([shop, dropOff])) : null);
  const courierStatus = booking?.status ?? null;
  const prepaid = order.paymentMethod !== "cash-on-delivery";
  const paidAt = order.paidAt ?? (prepaid ? null : order.codCollectedAt);
  const delivered = order.deliveredAt ?? null;

  const timeline: TimelineStep[] = [
    { key: "placed", label: "Order placed", at: iso(order.createdAt), done: true },
    { key: "paid", label: prepaid ? "Paid" : "Cash on Delivery", at: iso(paidAt), done: Boolean(paidAt) || !prepaid },
    { key: "packed", label: "Packed", at: iso(order.packedAt), done: Boolean(order.packedAt) },
    { key: "dispatched", label: `Handed to ${delivery.courier}`, at: booking?.bookedAt ?? null, done: true },
    { key: "rider", label: "Rider assigned", at: null, done: Boolean(rider?.name || rider?.plate) },
    { key: "picked-up", label: "Picked up", at: null, done: courierStatus ? PICKED_UP.has(courierStatus) : delivery.status !== "dispatched" },
    { key: "delivered", label: "Delivered", at: iso(delivered), done: delivery.status !== "dispatched" },
  ];

  return {
    ...delivery,
    courierStatus,
    live: booking?.live ?? false,
    liveMapUrl: delivery.courier === "Lalamove" && delivery.status === "dispatched" && !(courierStatus && ENDED.has(courierStatus))
      ? embeddableTrackingUrl(booking?.shareLink ?? delivery.trackingUrl) : null,
    lines: lines.map((line) => ({ product: line.productName, size: line.sizeLabel, quantity: line.quantity, priceInCentavos: line.priceInCentavos })),
    subtotalInCentavos: order.subtotalInCentavos,
    deliveryFeeInCentavos: order.deliveryFeeInCentavos,
    discountInCentavos: (order.seniorPwdDiscountInCentavos ?? 0) + (order.approvedDiscountInCentavos ?? 0),
    totalInCentavos: order.totalInCentavos,
    paymentMethod: order.paymentMethod,
    paid: Boolean(order.paidAt),
    address: address ? [address.street, address.barangay, address.city, address.province].filter(Boolean).join(", ") : null,
    shop,
    dropOff,
    rider,
    route: drawn,
    distanceMeters: booking?.distanceMeters ?? drawn?.distanceMeters ?? null,
    proofOfDeliveryUrl: booking?.podImageUrl ?? null,
    timeline,
  };
}
