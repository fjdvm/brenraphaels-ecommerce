import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import type { LalamoveClient } from "../couriers/lalamove";
import { required } from "../gateway";
import { orderLalamoveBookings, orders } from "../db/schema";

/**
 * Resolves a short-lived signed address for the Customer's own Delivery photo; null when there is none. An Order Lalamove
 * delivered has no Staff photo: its proof of delivery (the recipient's signature or photo) is used instead, read fresh from
 * Lalamove when it can be (its addresses may expire) and otherwise the one saved from the webhook.
 */
export function createDeliveryPhotoReader<
  TQueryResult extends PgQueryResultHKT,
  TSchema extends Record<string, unknown>,
>(db: PgDatabase<TQueryResult, TSchema>, send: typeof fetch = fetch, lalamove: Pick<LalamoveClient, "getOrder"> | null = null) {
  async function courierProof(customerId: string, orderId: number): Promise<string | null> {
    const [owned] = await db.select({ id: orders.id }).from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.customerId, customerId), inArray(orders.status, ["delivered", "received"]))).limit(1);
    if (!owned) return null;
    const [booking] = await db.select({ id: orderLalamoveBookings.id, podImageUrl: orderLalamoveBookings.podImageUrl })
      .from(orderLalamoveBookings).where(eq(orderLalamoveBookings.orderId, orderId))
      .orderBy(desc(orderLalamoveBookings.createdAt)).limit(1);
    if (!booking?.podImageUrl) return null;
    const fresh = lalamove ? await lalamove.getOrder(booking.id).then((details) => details.stops.at(-1)?.pod?.image ?? null).catch(() => null) : null;
    const url = fresh ?? booking.podImageUrl;
    return url.startsWith("https://") ? url : null;
  }

  return async function signedUrl(customerId: string, orderId: number): Promise<string | null> {
    const [order] = await db.select({ fileId: orders.deliveryPhotoFileId }).from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.customerId, customerId), isNotNull(orders.deliveryPhotoFileId))).limit(1);
    if (!order?.fileId) return courierProof(customerId, orderId);
    const base = required("API_GATEWAY_URL").replace(/\/$/, "");
    const response = await send(`${base}/files/${encodeURIComponent(order.fileId)}`, {
      headers: { Authorization: `Bearer ${required("API_GATEWAY_CALLER_KEY")}` },
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw new Error(`Delivery photo lookup failed: ${response.status}`);
    const file = await response.json();
    const url = new URL(file.url);
    if (file.id !== order.fileId || url.protocol !== "https:") throw new Error("Delivery photo lookup returned an unusable file.");
    return url.toString();
  };
}
