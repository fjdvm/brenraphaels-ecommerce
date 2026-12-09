// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { MouseEventHandler, ReactNode } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { Cart, CartLine } from "@/lib/orders/cart";

const { getPersistedCart, removeCartLine, updateCartLine, push } = vi.hoisted(() => ({
  getPersistedCart: vi.fn(),
  removeCartLine: vi.fn(),
  updateCartLine: vi.fn(),
  push: vi.fn(),
}));
vi.mock("@/app/(site)/cart/actions", () => ({ getPersistedCart, removeCartLine, updateCartLine }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("next/link", () => ({
  default: ({ children, href, onClick }: { children: ReactNode; href: string; onClick?: MouseEventHandler<HTMLAnchorElement> }) => <a href={href} onClick={onClick}>{children}</a>,
}));
vi.mock("@/components/features/orders/cart-thumbnail", () => ({ CartThumbnail: () => null }));

import { CartView, cartSaveDelayMs } from "@/components/features/orders/cart";
import { readCustomerCartCount, resetCustomerCartCount } from "@/lib/orders/customer-cart-count";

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
  render(<CartView customerHasCart initialCart={cart} quantityLimit={10} />);
  await act(async () => {});
}
const checkoutLink = () => screen.queryByRole("link", { name: "Checkout" });
const summary = () => screen.getByRole("complementary", { name: "Order summary" }).textContent;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  resetCustomerCartCount();
});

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

describe("Changing a Customer's Cart", () => {
  const quantityOf = (name: string) => screen.getByLabelText(`${name} quantity`).textContent;
  const plus = (name: string) => fireEvent.click(screen.getByRole("button", { name: `Increase ${name} quantity` }));
  const minus = (name: string) => fireEvent.click(screen.getByRole("button", { name: `Decrease ${name} quantity` }));
  /** A server action that stays pending until the test resolves it. */
  function pendingAction(mock: typeof updateCartLine) {
    let resolve!: (cart: Cart) => void;
    let reject!: (error: Error) => void;
    mock.mockImplementation(() => new Promise<Cart>((res, rej) => { resolve = res; reject = rej; }));
    return { resolve: (cart: Cart) => act(async () => resolve(cart)), reject: () => act(async () => reject(new Error("offline"))) };
  }

  test("uses the Cart the page arrived with instead of reading it again", async () => {
    await renderCart(cartOf([line(1)]));

    expect(getPersistedCart).not.toHaveBeenCalled();
  });

  test("+ changes the quantity, line total, Total and badge on the click, before anything is saved", async () => {
    vi.useFakeTimers();
    pendingAction(updateCartLine);
    await renderCart(cartOf([line(1)]));

    plus("Ube Halaya 1");

    expect(quantityOf("Ube Halaya 1")).toBe("2");
    expect(summary()).toContain("Subtotal (2 items)");
    expect(summary()).toContain("₱438");
    expect(readCustomerCartCount()).toBe(2);
    expect(updateCartLine).not.toHaveBeenCalled();
  });

  test("quick clicks send one save with the final quantity", async () => {
    vi.useFakeTimers();
    const server = pendingAction(updateCartLine);
    await renderCart(cartOf([line(1)]));

    plus("Ube Halaya 1");
    plus("Ube Halaya 1");
    plus("Ube Halaya 1");
    minus("Ube Halaya 1");
    await act(async () => { vi.advanceTimersByTime(cartSaveDelayMs); });

    expect(updateCartLine).toHaveBeenCalledTimes(1);
    expect(updateCartLine).toHaveBeenCalledWith(1, 3);
    await server.resolve(cartOf([line(1, { quantity: 3 })]));
    expect(quantityOf("Ube Halaya 1")).toBe("3");
  });

  test("a change made while a save is on its way stays on screen when that save lands", async () => {
    vi.useFakeTimers();
    const server = pendingAction(updateCartLine);
    await renderCart(cartOf([line(1)]));

    plus("Ube Halaya 1");
    await act(async () => { vi.advanceTimersByTime(cartSaveDelayMs); });
    plus("Ube Halaya 1");
    await server.resolve(cartOf([line(1, { quantity: 2 })]));

    expect(quantityOf("Ube Halaya 1")).toBe("3");
    expect(readCustomerCartCount()).toBe(3);
  });

  test("a save the server refuses puts the quantity back and says so", async () => {
    vi.useFakeTimers();
    const server = pendingAction(updateCartLine);
    await renderCart(cartOf([line(1)]));

    plus("Ube Halaya 1");
    await act(async () => { vi.advanceTimersByTime(cartSaveDelayMs); });
    await server.reject();

    expect(quantityOf("Ube Halaya 1")).toBe("1");
    expect(readCustomerCartCount()).toBe(1);
    expect(screen.getByRole("status").textContent).toBe("We couldn't update that Cart line. Please try again.");
  });

  test("Remove takes the line away at once and brings it back if the server refuses", async () => {
    const server = pendingAction(removeCartLine);
    await renderCart(cartOf([line(1), line(2)]));

    fireEvent.click(screen.getAllByRole("button", { name: "Remove" })[0]);

    expect(screen.queryByText("Ube Halaya 1")).toBeNull();
    expect(readCustomerCartCount()).toBe(1);
    expect(removeCartLine).toHaveBeenCalledWith(1);

    await server.reject();
    expect(screen.getByText("Ube Halaya 1")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("We couldn't remove that Cart line. Please try again.");
  });

  test("Checkout saves a quantity still waiting before it opens", async () => {
    vi.useFakeTimers();
    const server = pendingAction(updateCartLine);
    await renderCart(cartOf([line(1)]));

    plus("Ube Halaya 1");
    fireEvent.click(checkoutLink()!);

    expect(updateCartLine).toHaveBeenCalledWith(1, 2);
    expect(push).not.toHaveBeenCalled();
    await server.resolve(cartOf([line(1, { quantity: 2 })]));
    expect(push).toHaveBeenCalledWith("/checkout");
  });
});
