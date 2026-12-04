import { afterEach, describe, expect, test, vi } from "vitest";

const addSizeToCart = vi.hoisted(() => vi.fn());
vi.mock("@/app/(site)/cart/actions", () => ({ addSizeToCart }));

import { addProductSizeToCart } from "@/lib/orders/add-product-size";
import { readCustomerCartCount, resetCustomerCartCount, seedCustomerCartCount } from "@/lib/orders/customer-cart-count";

const order = {
  customerHasCart: true,
  product: { slug: "ube-halaya-smooth", name: "Ube Halaya Smooth" },
  size: { id: 7, label: "200 Grams Container", priceInCentavos: 21900 },
  quantity: 2,
};

afterEach(() => {
  resetCustomerCartCount();
  vi.clearAllMocks();
});

describe("Adding to a Customer's Cart", () => {
  test("moves the badge before the save lands, then takes the server's count", async () => {
    seedCustomerCartCount(1);
    let finish!: (result: { count: number }) => void;
    addSizeToCart.mockReturnValue(new Promise((resolve) => { finish = resolve; }));

    const adding = addProductSizeToCart(order);
    expect(readCustomerCartCount()).toBe(3);
    expect(addSizeToCart).toHaveBeenCalledWith(7, 2);

    finish({ count: 4 });
    await adding;
    expect(readCustomerCartCount()).toBe(4);
  });

  test("takes the units back off the badge when the save fails", async () => {
    seedCustomerCartCount(1);
    addSizeToCart.mockRejectedValue(new Error("offline"));

    await expect(addProductSizeToCart(order)).rejects.toThrow("offline");
    expect(readCustomerCartCount()).toBe(1);
  });
});
