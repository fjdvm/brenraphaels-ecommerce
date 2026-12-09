// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

const actions = vi.hoisted(() => ({ addCheckoutAddress: vi.fn(), placeOrder: vi.fn(), quoteCheckoutDelivery: vi.fn() }));
const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/app/(site)/(protected)/checkout/actions", () => actions);
// The map and the address pickers reach the network; a button stands in for dropping the pin.
vi.mock("@/components/features/orders/delivery-pin-map", () => ({
  DeliveryPinMap: ({ onPinChange }: { onPinChange: (pin: { lat: number; lng: number }) => void }) => (
    <button onClick={() => onPinChange({ lat: 14.5876543, lng: 121.1765432 })} type="button">Drop pin</button>
  ),
}));
vi.mock("@/components/features/address/psgc-address-fields", () => ({ fetchPsgcOptions: vi.fn(), PsgcAddressFields: () => null }));
vi.mock("@/components/features/address/use-my-location", () => ({ UseMyLocation: () => null }));

import { CheckoutView } from "@/components/features/orders/checkout";
import { COD_ENABLED } from "@/lib/orders/cod";
import type { Cart } from "@/lib/orders/cart";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const cart = {
  lines: [{ id: 7, productName: "Ube Halaya", sizeLabel: "250g jar", quantity: 1, priceInCentavos: 21_900, available: true, imageUrl: null }],
  subtotalInCentavos: 21_900,
} as unknown as Cart;
const home = { id: 1, label: "Home", street: "1 Rizal St", barangay: "San Roque", city: "Antipolo", province: "Rizal", postalCode: "1870", country: "Philippines", isDefault: true };
const work = { ...home, id: 2, label: "Work", isDefault: false, street: "2 Sumulong Hwy" };
const view = (props: Partial<Parameters<typeof CheckoutView>[0]> = {}) =>
  render(<CheckoutView cart={cart} addresses={[home, work]} onlinePayments codEnabled={false} {...props} />);

describe("Cash on Delivery at checkout", () => {
  test("the shop has it switched on again (2026-12-08), and checkout offers it first", () => {
    expect(COD_ENABLED).toBe(true);
    render(<CheckoutView cart={cart} addresses={[home, work]} onlinePayments />);
    expect((screen.getByLabelText(/Cash on Delivery/) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByLabelText("GCash")).toBeTruthy();
  });

  test("switched off, there is no COD choice or note, and an online method is chosen from the start", () => {
    view();
    expect(screen.queryByLabelText(/Cash on Delivery/)).toBeNull();
    expect(screen.queryByTestId("cod-note")).toBeNull();
    expect(screen.queryByTestId("cod-over-limit-note")).toBeNull();
    expect((screen.getByLabelText("GCash") as HTMLInputElement).checked).toBe(true);
    expect(screen.getByTestId("pay-first-note")).toBeTruthy();
  });
});

describe("the payment list", () => {
  test("is one column of rows, and only the chosen row opens to say where to pay", () => {
    view();
    const list = screen.getByTestId("payment-options");
    expect(list.className).not.toMatch(/grid/);
    expect(list.querySelectorAll("input[type=radio]")).toHaveLength(3);
    expect(screen.getByTestId("payment-detail-gcash").textContent).toMatch(/redirected to Xendit's secure page to pay with GCash/);
    fireEvent.click(screen.getByLabelText("Maya"));
    expect(screen.queryByTestId("payment-detail-gcash")).toBeNull();
    expect(screen.getByTestId("payment-detail-maya").textContent).toMatch(/pay with Maya/);
  });
});

describe("the payment logos", () => {
  test("GCash and Maya show their own mark; bank transfer shows a bank", () => {
    view();
    const list = screen.getByTestId("payment-options");
    expect(list.querySelector("img[data-logo=gcash]")?.getAttribute("src")).toBe("/images/payment-methods/gcash.png");
    expect(list.querySelector("img[data-logo=maya]")?.getAttribute("src")).toBe("/images/payment-methods/maya.png");
    expect(list.querySelector("img[data-logo=bank-transfer]")).toBeNull();
    expect(list.querySelectorAll("img").length).toBe(2);
  });
});

describe("Add an Address", () => {
  test("closes once the Address is saved, and the new Address is chosen", async () => {
    actions.addCheckoutAddress.mockResolvedValue({ addressId: 9 });
    view();
    fireEvent.click(screen.getByRole("button", { name: /Add an address/ }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Street address/), { target: { value: "3 Marcos Hwy" } });
    fireEvent.change(screen.getByLabelText(/Postal code/), { target: { value: "1870" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Add Address" })); });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(actions.addCheckoutAddress).toHaveBeenCalledTimes(1);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  test("opens again with an empty form", async () => {
    actions.addCheckoutAddress.mockResolvedValue({ addressId: 9 });
    view();
    fireEvent.click(screen.getByRole("button", { name: /Add an address/ }));
    fireEvent.change(screen.getByLabelText(/Street address/), { target: { value: "3 Marcos Hwy" } });
    fireEvent.change(screen.getByLabelText(/Postal code/), { target: { value: "1870" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Add Address" })); });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: /Add an address/ }));
    expect((screen.getByLabelText(/Street address/) as HTMLInputElement).value).toBe("");
  });
});

describe("the delivery quote", () => {
  const later = () => new Date(Date.now() + 5 * 60_000).toISOString();

  test("is asked once per Address and pin: switching back shows the fee at once", async () => {
    actions.quoteCheckoutDelivery.mockImplementation(async ({ addressId }: { addressId: number }) => ({ ok: true, priceInCentavos: addressId === 1 ? 9_900 : 12_000, expiresAt: later() }));
    view({ liveQuotes: true });
    fireEvent.click(screen.getByRole("button", { name: "Drop pin" }));
    await screen.findAllByText("₱99.00");
    fireEvent.click(screen.getByLabelText(/^Work/));
    await screen.findAllByText("₱120.00");
    fireEvent.click(screen.getByLabelText(/^Home/));
    expect(screen.getAllByText("₱99.00").length).toBeGreaterThan(0);
    expect(screen.queryByText("Getting a quote…")).toBeNull();
    expect(actions.quoteCheckoutDelivery).toHaveBeenCalledTimes(2);
  });

  test("asks again once Lalamove's quote has run out", async () => {
    actions.quoteCheckoutDelivery.mockResolvedValue({ ok: true, priceInCentavos: 9_900, expiresAt: new Date(Date.now() + 10_000).toISOString() });
    view({ liveQuotes: true });
    fireEvent.click(screen.getByRole("button", { name: "Drop pin" }));
    await screen.findAllByText("₱99.00");
    fireEvent.click(screen.getByRole("button", { name: "Drop pin" }));
    await waitFor(() => expect(actions.quoteCheckoutDelivery).toHaveBeenCalledTimes(2));
  });

  test("a failed quote is not kept", async () => {
    actions.quoteCheckoutDelivery.mockResolvedValueOnce({ ok: false, message: "Lalamove is busy." }).mockResolvedValueOnce({ ok: true, priceInCentavos: 9_900, expiresAt: later() });
    view({ liveQuotes: true });
    fireEvent.click(screen.getByRole("button", { name: "Drop pin" }));
    await screen.findAllByText(/couldn't get a delivery fee for your pin/);
    fireEvent.click(screen.getByRole("button", { name: "Drop pin" }));
    await screen.findAllByText("₱99.00");
    expect(actions.quoteCheckoutDelivery).toHaveBeenCalledTimes(2);
  });
});
