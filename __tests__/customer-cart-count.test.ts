import { afterEach, describe, expect, test } from "vitest";

import {
  adjustCustomerCartCount,
  readCustomerCartCount,
  resetCustomerCartCount,
  seedCustomerCartCount,
  setCustomerCartCount,
  settleCustomerCartCount,
} from "@/lib/orders/customer-cart-count";

afterEach(resetCustomerCartCount);

describe("Customer Cart count", () => {
  test("is unknown until the server seeds it, then moves with each change", () => {
    adjustCustomerCartCount(2);
    expect(readCustomerCartCount()).toBeUndefined();

    seedCustomerCartCount(3);
    adjustCustomerCartCount(2);
    expect(readCustomerCartCount()).toBe(5);

    adjustCustomerCartCount(-9);
    expect(readCustomerCartCount()).toBe(0);

    setCustomerCartCount(4);
    expect(readCustomerCartCount()).toBe(4);
  });

  test("takes a save's count only once no other save is on its way", async () => {
    seedCustomerCartCount(0);
    let finishFirst!: (count: number) => void;
    let finishSecond!: (count: number) => void;
    adjustCustomerCartCount(1);
    const first = settleCustomerCartCount(new Promise<number>((resolve) => { finishFirst = resolve; }), (count) => count);
    adjustCustomerCartCount(1);
    const second = settleCustomerCartCount(new Promise<number>((resolve) => { finishSecond = resolve; }), (count) => count);

    finishFirst(1);
    await first;
    expect(readCustomerCartCount()).toBe(2);

    finishSecond(2);
    await second;
    expect(readCustomerCartCount()).toBe(2);
  });
});
