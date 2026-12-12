// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

const actions = vi.hoisted(() => ({ addCheckoutAddress: vi.fn(), placeOrder: vi.fn(), quoteCheckoutDelivery: vi.fn() }));
const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
// Cash on Delivery is switched off in the shop (2026-12-06); these tests cover its kept code, switched on.
vi.mock("@/lib/orders/cod", async (original) => ({ ...(await original<typeof import("@/lib/orders/cod")>()), COD_ENABLED: true }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/app/(site)/(protected)/checkout/actions", () => actions);

import { CheckoutView } from "@/components/features/orders/checkout";
import type { Cart } from "@/lib/orders/cart";
import { PAY_FIRST_NEEDS_QUOTE } from "@/lib/orders/pay-first";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const cart = {
  lines: [{ id: 7, productName: "Ube Halaya", sizeLabel: "250g jar", quantity: 2, priceInCentavos: 21_900, available: true, imageUrl: null }],
  subtotalInCentavos: 43_800,
} as unknown as Cart;
const home = { id: 1, label: "Home", street: "1 Rizal St", barangay: "San Roque", city: "Antipolo", province: "Rizal", postalCode: "1870", country: "Philippines", isDefault: true };
// Free delivery gives the final total without a map, so the pay-first path can run in jsdom.
const view = (props: Partial<Parameters<typeof CheckoutView>[0]> = {}) =>
  render(<CheckoutView cart={cart} addresses={[home]} onlinePayments freeDeliveryThresholdInCentavos={10_000} {...props} />);
const chooseGcash = () => fireEvent.click(screen.getByLabelText(/QR Ph/, { selector: "input[value=qrph]" }));
const submit = () => screen.getAllByRole("button").find((button) => /^(Pay|Place order)/.test(button.textContent ?? "")) as HTMLButtonElement;

describe("checkout pays first online", () => {
  test("Cash on Delivery says Place order and keeps the shop's confirmation", () => {
    view();
    expect(submit().textContent).toMatch(/^Place order/);
    expect(screen.getByText("You can cancel your order until the shop confirms it.")).toBeTruthy();
    expect(screen.queryByTestId("pay-first-note")).toBeNull();
  });

  test("Cash on Delivery shows the shop's COD note, and an online method hides it", () => {
    view();
    const note = screen.getByTestId("cod-note").textContent;
    expect(note).toMatch(/We accept Cash on Delivery \(COD\) for orders ₱1,000 and below\. For orders above ₱1,000, we require Online payment\./);
    expect(note).toMatch(/Please prepare the exact amount for COD .* Thank you!/);
    chooseGcash();
    expect(screen.queryByTestId("cod-note")).toBeNull();
  });

  test("an online method says Pay with the total and explains Xendit and the receipt", () => {
    view();
    chooseGcash();
    expect(submit().textContent).toMatch(/^Pay ₱438/);
    expect(submit().disabled).toBe(false);
    expect(screen.getByTestId("pay-first-note").textContent).toMatch(/Xendit.*receipt/);
    expect(screen.queryByTestId("pending-confirmation-note")).toBeNull();
    expect(screen.getByText(/redirected to Xendit's secure page to scan a QR Ph code/)).toBeTruthy();
  });

  test("Pay is blocked while the fee is unknown, and Cash on Delivery stays open", () => {
    view({ freeDeliveryThresholdInCentavos: null });
    chooseGcash();
    expect(submit().textContent).toMatch(/^Pay$/);
    expect(submit().disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/Cash on Delivery/, { selector: "input[value=cash-on-delivery]" }));
    expect(submit().disabled).toBe(false);
  });

  test("confirming goes straight to Xendit's page", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    actions.placeOrder.mockResolvedValue({ orderId: 9, invoiceUrl: "https://checkout-staging.xendit.co/web/inv_9" });
    view();
    chooseGcash();
    fireEvent.click(submit());
    fireEvent.click(screen.getAllByRole("button", { name: /^Pay ₱438/ }).at(-1)!);
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://checkout-staging.xendit.co/web/inv_9"));
    expect(router.push).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  test("the emptied Cart never replaces the checkout: only Redirecting shows until the browser leaves", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    let resolve!: (placed: { orderId: number; invoiceUrl: string }) => void;
    actions.placeOrder.mockReturnValue(new Promise((done) => { resolve = done; }));
    const { rerender } = view();
    chooseGcash();
    fireEvent.click(submit());
    fireEvent.click(screen.getAllByRole("button", { name: /^Pay ₱438/ }).at(-1)!);
    expect(screen.getByTestId("leaving-checkout").textContent).toMatch(/Redirecting you to secure payment/);
    // The action's refresh arrives with the Cart already emptied.
    rerender(<CheckoutView cart={{ lines: [], subtotalInCentavos: 0 } as unknown as Cart} addresses={[home]} onlinePayments freeDeliveryThresholdInCentavos={10_000} />);
    resolve({ orderId: 9, invoiceUrl: "https://checkout-staging.xendit.co/web/inv_9" });
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://checkout-staging.xendit.co/web/inv_9"));
    expect(screen.queryByText("Your cart is empty")).toBeNull();
    expect(screen.getByTestId("leaving-checkout")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Not moving? Open the payment page" }).getAttribute("href")).toBe("https://checkout-staging.xendit.co/web/inv_9");
    vi.unstubAllGlobals();
  });

  test("when Xendit's page could not open, the Customer lands on the Order to pay from there", async () => {
    actions.placeOrder.mockResolvedValue({ orderId: 9 });
    view();
    chooseGcash();
    fireEvent.click(submit());
    fireEvent.click(screen.getAllByRole("button", { name: /^Pay ₱438/ }).at(-1)!);
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/checkout/placed/9"));
  });

  test("a refused Order shows why", async () => {
    actions.placeOrder.mockRejectedValue(new Error(PAY_FIRST_NEEDS_QUOTE));
    view();
    chooseGcash();
    fireEvent.click(submit());
    fireEvent.click(screen.getAllByRole("button", { name: /^Pay ₱438/ }).at(-1)!);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(PAY_FIRST_NEEDS_QUOTE));
    expect(screen.queryByTestId("leaving-checkout")).toBeNull();
    expect(submit().textContent).toMatch(/^Pay ₱438/);
  });
});
