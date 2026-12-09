import { formatPeso } from "@/lib/catalog/currency";
import { loadFreeDeliveryThreshold } from "@/lib/orders/free-delivery-threshold";
import { freeShippingThreshold } from "@/lib/site/store-info";

/** "₱4,000.00" for 400000 centavos: every amount shows its 2 decimals. */
export function formatFreeShippingAmount(centavos: number): string {
  return formatPeso(centavos);
}

/**
 * The amount in the banner: the Free delivery threshold a Manager or the CEO saved in CREOMS, read fresh on each render.
 * When it cannot be read the banner keeps the shop's standing amount instead of going blank.
 */
export async function FreeShippingAmount(): Promise<string> {
  const centavos = await loadFreeDeliveryThreshold();
  return formatFreeShippingAmount(centavos ?? freeShippingThreshold * 100);
}
