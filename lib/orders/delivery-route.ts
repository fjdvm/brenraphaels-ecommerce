import { eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { roadRoute, straightRoute, type RoadRoute, type RoutePoint } from "../couriers/route";
import { orderDeliveryAddresses, orders } from "../db/schema";
import { storeLocation } from "../site/store-info";

type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;
type Router = (points: RoutePoint[]) => Promise<RoadRoute | null>;

/** The road from `from` (the shop unless given) to the Customer's checkout pin; straight lines if the roads cannot be read. */
export async function shopToDropOffRoute(dropOff: RoutePoint, route: Router = roadRoute, from: RoutePoint = storeLocation): Promise<RoadRoute | null> {
  return route([from, dropOff]).catch(() => straightRoute([from, dropOff]));
}

/**
 * The shop-to-checkout-pin road route of one Order, for CREOMS's Delivery map when there is no live Lalamove route: a
 * manual (pasted link, Grab or J&T) booking, or Lalamove not answering (fjdvm/epic-crms#842). Read-only. Undefined when the
 * Order does not exist; `route: null` when it has no checkout pin.
 */
export async function orderDeliveryRoute(db: Db, orderId: number, route: Router = roadRoute): Promise<{ route: RoadRoute | null } | undefined> {
  const [order] = await db.select({ id: orders.id }).from(orders).where(eq(orders.id, orderId));
  if (!order) return undefined;
  const [address] = await db.select({ lat: orderDeliveryAddresses.latitude, lng: orderDeliveryAddresses.longitude })
    .from(orderDeliveryAddresses).where(eq(orderDeliveryAddresses.orderId, orderId));
  if (address?.lat == null || address.lng == null) return { route: null };
  return { route: await shopToDropOffRoute({ lat: address.lat, lng: address.lng }, route) };
}
