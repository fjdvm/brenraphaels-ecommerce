import { z } from "zod";

import { createLalamoveClient, lalamoveConfig, type LalamoveClient, type Quote } from "@/lib/couriers/lalamove";
import { address as storeAddress, storeLocation } from "@/lib/site/store-info";

/** A delivery pin: a point inside the Philippines, rounded to about 1 m. */
export const deliveryPin = z.object({
  lat: z.number().min(4.5, "Drop the pin inside the Philippines.").max(21.5, "Drop the pin inside the Philippines."),
  lng: z.number().min(116, "Drop the pin inside the Philippines.").max(127, "Drop the pin inside the Philippines."),
}).transform(({ lat, lng }) => ({ lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 }));
export type DeliveryPin = z.infer<typeof deliveryPin>;

export const STORE_PICKUP_POINT = { lat: storeLocation.lat, lng: storeLocation.lng, address: storeAddress };

/** Motorcycle unless the cart is too big for one rider's box. */
export function serviceTypeFor(totalQuantity: number): "MOTORCYCLE" | "SEDAN" {
  return totalQuantity > 12 ? "SEDAN" : "MOTORCYCLE";
}

export type DeliveryQuoteResult =
  | { ok: true; quote: Quote }
  | { ok: false; reason: "unavailable" | "failed"; message: string };

/**
 * A live Lalamove fee from the store to the pin. Never throws: when Lalamove is not set up or fails, checkout falls back to the
 * old rule (the shop quotes the fee by hand) and says so.
 */
export async function quoteDelivery(
  pin: DeliveryPin,
  addressText: string,
  totalQuantity: number,
  client: LalamoveClient | null = defaultClient(),
): Promise<DeliveryQuoteResult> {
  if (!client) return { ok: false, reason: "unavailable", message: "Live delivery quotes are off. The shop will confirm your delivery fee." };
  try {
    const quote = await client.quote(STORE_PICKUP_POINT, { ...pin, address: addressText }, serviceTypeFor(totalQuantity));
    return { ok: true, quote };
  } catch (error) {
    console.error("Lalamove quote failed", error);
    return { ok: false, reason: "failed", message: "We couldn't get a delivery quote for that spot right now. The shop will confirm your delivery fee." };
  }
}

export function defaultClient(): LalamoveClient | null {
  const config = lalamoveConfig();
  return config ? createLalamoveClient(config) : null;
}
