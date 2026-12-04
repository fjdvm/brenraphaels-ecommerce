// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { Cart, CartLine } from "@/lib/orders/cart";

const getPersistedCart = vi.hoisted(() => vi.fn());
vi.mock("@/app/(site)/cart/actions", () => ({ getPersistedCart, removeCartLine: vi.fn(), updateCartLine: vi.fn() }));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: ReactNode; href: string }) => <a href={href}>{children}</a> }));
vi.mock("@/components/features/orders/cart-thumbnail", () => ({ CartThumbnail: () => null }));

import { CartView } from "@/components/features/orders/cart";

const line = (id: number, overrides: Partial<CartLine> = {}): CartLine => ({
  id,
  sizeId: id * 10,
  productSlug: "ube-halaya",
  productName: `Ube Halaya ${id}`,
  sizeLabel: "200g",
  imageUrl: null,
  priceInCentavos: 21900,
  quantity: 1,
  available: true,
  left: null,
  ...overrides,
});
const cartOf = (lines: CartLine[]): Cart => ({ lines, subtotalInCentavos: lines.reduce((sum, l) => sum + l.priceInCentavos * l.quantity, 0) });

async function renderCart(cart: Cart) {
  getPersistedCart.mockResolvedValue(cart);
  render(<CartView customerHasCart initialCart={cart} />);
  await act(async () => {});
}
const checkoutLink = () => screen.queryByRole("link", { name: "Checkout" });
const summary = () => screen.getByRole("complementary", { name: "Order summary" }).textContent;

afterEach(cleanup);

describe("Cart selection", () => {
  test("every available line starts chosen and checks out the whole Cart", async () => {
    await renderCart(cartOf([line(1), line(2, { priceInCentavos: 40000 })]));

    expect(summary()).toContain("Subtotal (2 items)");
    expect(summary()).toContain("₱619");
    expect(checkoutLink()?.getAttribute("href")).toBe("/checkout");
  });

  test("unticking a line takes it out of the total and the checkout link", async () => {
    await renderCart(cartOf([line(1), line(2, { priceInCentavos: 40000 })]));

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Ube Halaya 2 (200g)" }));

    expect(summary()).toContain("Subtotal (1 item)");
    expect(summary()).toContain("₱219");
    expect(checkoutLink()?.getAttribute("href")).toBe("/checkout?sizes=10");
  });

  test("with nothing chosen, Checkout is disabled and says why", async () => {
    await renderCart(cartOf([line(1), line(2)]));

    fireEvent.click(screen.getAllByRole("checkbox")[0]);

    expect(checkoutLink()).toBeNull();
    expect((screen.getByRole("button", { name: "Checkout" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Select at least one item to check out.")).toBeTruthy();

    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    expect(checkoutLink()?.getAttribute("href")).toBe("/checkout");
  });

  test("an unavailable line starts unticked and is left out of checkout", async () => {
    await renderCart(cartOf([line(1), line(2, { available: false, blockedReason: "Sold out." })]));

    const blocked = screen.getByRole("checkbox", { name: "Select Ube Halaya 2 (200g)" }) as HTMLInputElement;
    expect(blocked.checked).toBe(false);
    expect(blocked.disabled).toBe(true);
    expect(checkoutLink()?.getAttribute("href")).toBe("/checkout?sizes=10");
  });
});
