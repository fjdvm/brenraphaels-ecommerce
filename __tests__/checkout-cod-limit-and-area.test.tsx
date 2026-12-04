// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

const actions = vi.hoisted(() => ({ addCheckoutAddress: vi.fn(), placeOrder: vi.fn(), quoteCheckoutDelivery: vi.fn() }));
const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/app/(site)/(protected)/checkout/actions", () => actions);

import { CheckoutView } from "@/components/features/orders/checkout";
import type { Cart } from "@/lib/orders/cart";
import { COD_OVER_LIMIT_MESSAGE } from "@/lib/orders/cod-limit";
import { OUTSIDE_DELIVERY_AREA_MESSAGE } from "@/lib/orders/delivery-area";
import { ALL_PAYMENT_METHODS_AVAILABLE } from "@/lib/orders/payment-methods";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const cartOf = (quantity: number) => ({
  lines: [{ id: 7, productName: "Ube Halaya Smooth", sizeLabel: "Jar", quantity, priceInCentavos: 21_900, available: true, imageUrl: null }],
  subtotalInCentavos: 21_900 * quantity,
}) as unknown as Cart;
const home = { id: 1, label: "Home", street: "1 Rizal St", barangay: "San Roque", city: "Antipolo", province: "Rizal", postalCode: "1870", country: "Philippines", isDefault: true };
const cavite = { id: 2, label: "Work", street: "2 Main St", barangay: "Poblacion", city: "Imus", province: "Cavite", region: "CALABARZON", postalCode: "4103", country: "Philippines", isDefault: false };
const view = (props: Partial<Parameters<typeof CheckoutView>[0]> = {}) =>
  render(<CheckoutView cart={cartOf(10)} addresses={[home]} onlinePayments freeDeliveryThresholdInCentavos={10_000} {...props} />);
const cod = () => screen.getByLabelText(/Cash on Delivery/, { selector: "input[value=cash-on-delivery]" }) as HTMLInputElement;
const radio = (value: string) => document.querySelector(`input[value="${value}"]`) as HTMLInputElement;
const submit = () => screen.getAllByRole("button").find((button) => /^(Pay|Place order)/.test(button.textContent ?? "")) as HTMLButtonElement;

describe("checkout: the ₱1,000 Cash on Delivery limit", () => {
  test("over ₱1,000, COD is disabled, GCash is chosen and the reason shows", () => {
    view();
    expect(cod().disabled).toBe(true);
    expect(cod().checked).toBe(false);
    expect(radio("gcash").checked).toBe(true);
    expect(screen.getByTestId("cod-over-limit-note").textContent).toBe(COD_OVER_LIMIT_MESSAGE);
    expect(screen.getByText("For orders ₱1,000 and below.")).toBeTruthy();
    expect(submit().textContent).toMatch(/^Pay ₱2,190/);
  });

  test("clicking the disabled COD choice never switches to it", () => {
    view();
    fireEvent.click(cod());
    expect(radio("gcash").checked).toBe(true);
  });

  test("₱1,000 or less keeps COD as today", () => {
    view({ cart: cartOf(4) });
    expect(cod().disabled).toBe(false);
    expect(cod().checked).toBe(true);
    expect(screen.queryByTestId("cod-over-limit-note")).toBeNull();
    expect(submit().textContent).toMatch(/^Place order/);
  });

  test("a discount that brings the items to ₱1,000 or less allows COD", () => {
    view({ cart: { ...cartOf(5), subtotalInCentavos: 109_500 } as Cart, seniorPwdDiscount: { label: "20% off", discountInCentavos: 9_500 } });
    expect(cod().disabled).toBe(false);
  });

  test("over ₱1,000 with every online method off, nothing can be placed", () => {
    view({ availability: { ...ALL_PAYMENT_METHODS_AVAILABLE, gcash: false, maya: false, "bank-transfer": false } });
    expect(submit().disabled).toBe(true);
    expect(screen.getByTestId("no-payment-method-note")).toBeTruthy();
  });

  test("a GCash that is off falls back to the next online method", () => {
    view({ availability: { ...ALL_PAYMENT_METHODS_AVAILABLE, gcash: false } });
    expect(radio("maya").checked).toBe(true);
  });
});

describe("checkout: delivery only to NCR and Rizal", () => {
  test("an Address outside the area cannot be chosen and says why", () => {
    view({ cart: cartOf(1), addresses: [home, cavite] });
    expect(radio("2").disabled).toBe(true);
    expect(radio("1").checked).toBe(true);
    expect(screen.getByText(OUTSIDE_DELIVERY_AREA_MESSAGE)).toBeTruthy();
  });

  test("an outside default is skipped for an Address in the area", () => {
    view({ cart: cartOf(1), addresses: [{ ...cavite, isDefault: true }, { ...home, isDefault: false }] });
    expect(radio("1").checked).toBe(true);
  });

  test("with only Addresses outside the area, nothing is chosen and placing is blocked", () => {
    view({ cart: cartOf(1), addresses: [cavite] });
    expect(radio("2").checked).toBe(false);
    expect(submit().disabled).toBe(true);
  });
});
