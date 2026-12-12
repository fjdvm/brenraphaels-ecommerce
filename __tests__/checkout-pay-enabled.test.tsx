// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

const actions = vi.hoisted(() => ({ addCheckoutAddress: vi.fn(), placeOrder: vi.fn(), quoteCheckoutDelivery: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/app/(site)/(protected)/checkout/actions", () => actions);
// Leaflet does not run in jsdom: a stand-in map whose button drops the pin, as a drag would.
vi.mock("@/components/features/orders/delivery-pin-map", () => ({
  DeliveryPinMap: ({ onPinChange }: { onPinChange: (pin: { lat: number; lng: number }) => void }) => (
    <button onClick={() => onPinChange({ lat: 14.68, lng: 121.08 })} type="button">Drop pin</button>
  ),
}));

import { CheckoutView } from "@/components/features/orders/checkout";
import type { Cart } from "@/lib/orders/cart";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const cart = {
  lines: [{ id: 7, productName: "Ube Halaya", sizeLabel: "200 Grams Container", quantity: 10, priceInCentavos: 21_900, available: true, imageUrl: null }],
  subtotalInCentavos: 219_000,
} as unknown as Cart;
const home = { id: 2, label: "Home", street: "Manggahan", barangay: "Commonwealth", city: "Quezon City", province: "Metro Manila", postalCode: "1121", country: "Philippines", isDefault: false };
const view = (props: Partial<Parameters<typeof CheckoutView>[0]> = {}) =>
  render(<CheckoutView cart={cart} addresses={[home]} onlinePayments liveQuotes freeDeliveryThresholdInCentavos={100_000} {...props} />);
const chooseMaya = () => fireEvent.click(screen.getByLabelText(/QR Ph/, { selector: "input[value=qrph]" }));
const submit = () => screen.getAllByRole("button").find((button) => /^(Pay|Place order)/.test(button.textContent ?? "")) as HTMLButtonElement;

describe("the Pay button with live quotes", () => {
  test("Free delivery does not wait for a Lalamove quote once the pin is down", () => {
    actions.quoteCheckoutDelivery.mockReturnValue(new Promise(() => {}));
    view();
    chooseMaya();
    expect(submit().disabled).toBe(true);
    expect(screen.getByTestId("submit-blocked-reason").textContent).toMatch(/pin/i);
    fireEvent.click(screen.getByRole("button", { name: "Drop pin" }));
    expect(submit().disabled).toBe(false);
    expect(screen.queryByTestId("submit-blocked-reason")).toBeNull();
  });

  test("a paid delivery still waits for its quote, and says so", () => {
    actions.quoteCheckoutDelivery.mockReturnValue(new Promise(() => {}));
    view({ freeDeliveryThresholdInCentavos: null });
    chooseMaya();
    fireEvent.click(screen.getByRole("button", { name: "Drop pin" }));
    expect(submit().disabled).toBe(true);
    expect(screen.getByTestId("submit-blocked-reason").textContent).toMatch(/delivery fee/i);
  });
});
