import { afterEach, describe, expect, test, vi } from "vitest";

const { refresh, store } = vi.hoisted(() => ({
  refresh: vi.fn(),
  store: {
    get: vi.fn(),
    count: vi.fn(),
    addLine: vi.fn(),
    updateLine: vi.fn(),
    removeLine: vi.fn(),
    mergeVisitorCart: vi.fn(),
  },
}));
vi.mock("next/cache", () => ({ refresh }));
vi.mock("@/lib/db", () => ({ getDatabase: () => ({}) }));
vi.mock("@/lib/orders/cart", () => ({ createCartStore: () => store }));
vi.mock("@/lib/customer/current-visitor", () => ({ currentCustomerId: async () => "customer-1" }));

import { addSizeToCart, mergeVisitorCart, removeCartLine, updateCartLine } from "@/app/(site)/cart/actions";

const cart = { lines: [], subtotalInCentavos: 0 };

afterEach(() => vi.clearAllMocks());

describe("Cart actions", () => {
  test("adding returns the new count without reading the whole Cart or re-rendering the page", async () => {
    store.count.mockResolvedValue(3);

    await expect(addSizeToCart(7, 1)).resolves.toEqual({ count: 3 });
    expect(store.addLine).toHaveBeenCalledWith("customer-1", 7, 1);
    expect(store.get).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  test("changing or removing a line returns the Cart without re-rendering the page", async () => {
    store.updateLine.mockResolvedValue(cart);
    store.removeLine.mockResolvedValue(cart);

    await expect(updateCartLine(1, 2)).resolves.toBe(cart);
    await expect(removeCartLine(1)).resolves.toBe(cart);
    expect(refresh).not.toHaveBeenCalled();
  });

  test("merging a Visitor Cart at sign-in re-renders the page for the header count", async () => {
    store.mergeVisitorCart.mockResolvedValue(cart);

    await mergeVisitorCart("visitor-1", [{ sizeId: 7, quantity: 1 }]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
