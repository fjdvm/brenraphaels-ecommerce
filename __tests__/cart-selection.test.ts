import { describe, expect, test } from "vitest";

import { checkoutHref, onlySizes, parseSizesParam } from "@/lib/orders/cart-selection";

const line = (sizeId: number, priceInCentavos: number, quantity: number) => ({ sizeId, priceInCentavos, quantity });
const cart = { lines: [line(3, 21900, 2), line(7, 40000, 1)], subtotalInCentavos: 83800 };

describe("Cart selection", () => {
  test("keeps only the chosen lines and totals them", () => {
    expect(onlySizes(cart as never, [7])).toEqual({ lines: [line(7, 40000, 1)], subtotalInCentavos: 40000 });
  });

  test("no selection keeps the whole Cart", () => {
    expect(onlySizes(cart as never, undefined)).toBe(cart);
  });

  test("reads the sizes parameter and drops anything that is not a Size id", () => {
    expect(parseSizesParam("3,7")).toEqual([3, 7]);
    expect(parseSizesParam(["3", "3,x,-1,0,2.5"])).toEqual([3]);
    expect(parseSizesParam("x")).toBeUndefined();
    expect(parseSizesParam(undefined)).toBeUndefined();
  });

  test("links to plain checkout when every line is chosen", () => {
    expect(checkoutHref([3, 7], true)).toBe("/checkout");
    expect(checkoutHref([3], false)).toBe("/checkout?sizes=3");
  });
});
