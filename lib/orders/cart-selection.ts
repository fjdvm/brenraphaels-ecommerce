import type { Cart } from "./cart";

/** Checkout carries the chosen Cart lines as Size ids: a Cart holds one line per Size, for visitors and Customers alike. */
export const sizesParam = "sizes";

/** The chosen lines only, with the subtotal over them. No selection means the whole Cart. */
export function onlySizes<C extends Pick<Cart, "lines" | "subtotalInCentavos">>(cart: C, sizeIds?: readonly number[]): C {
  if (!sizeIds) return cart;
  const chosen = new Set(sizeIds);
  const lines = cart.lines.filter((line) => chosen.has(line.sizeId));
  return {
    ...cart,
    lines,
    subtotalInCentavos: lines.reduce((subtotal, line) => subtotal + line.priceInCentavos * line.quantity, 0),
  };
}

/** Reads `?sizes=3,7`; anything that is not a positive whole number is dropped, and nothing left means no selection. */
export function parseSizesParam(value: string | string[] | undefined): number[] | undefined {
  const raw = Array.isArray(value) ? value.join(",") : value;
  if (!raw) return undefined;
  const ids = [...new Set(raw.split(",").map((part) => Number(part.trim())).filter((id) => Number.isInteger(id) && id > 0))];
  return ids.length > 0 ? ids : undefined;
}

/** Checkout for the chosen lines; the plain URL when every line is chosen. */
export function checkoutHref(sizeIds: readonly number[], allChosen: boolean) {
  return allChosen ? "/checkout" : `/checkout?${sizesParam}=${sizeIds.join(",")}`;
}
