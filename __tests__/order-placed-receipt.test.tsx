// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

vi.mock("@/app/(site)/(protected)/profile/orders/actions", () => ({ payOrderOnline: vi.fn(), submitPaymentProof: vi.fn() }));

import { OrderPlacedView } from "@/components/features/orders/order-placed";
import type { Order } from "@/lib/orders/orders";

afterEach(cleanup);

const order = (overrides: Partial<Order>): Order => ({
  id: 12, fulfillmentMethod: "delivery", paymentMethod: "gcash", status: "confirmed", subtotalInCentavos: 21_900, deliveryFeeInCentavos: 13_600,
  totalInCentavos: 35_500, confirmedAt: new Date(), paymentDeadlineAt: new Date(Date.now() + 3_600_000),
  createdAt: new Date("2026-11-30T04:00:00Z"), lines: [{ productName: "Ube Powder", sizeLabel: "100 g", priceInCentavos: 21_900, quantity: 1, imageUrl: null }],
  deliveryAddress: null, paymentProof: null, paidById: null, paidByName: null, paidAt: null, deliveryPhotoRemovedAt: null, deliveryPhotoFileId: null, courier: null,
  ...overrides,
} as Order);
const online = { testMode: true };

describe("a cancelled Order (epic-crms#927)", () => {
  test("says it was cancelled and offers no payment, when the Customer comes back from Xendit's closed invoice", () => {
    render(<OrderPlacedView onlinePayments={online} order={order({ status: "cancelled" })} />);
    expect(screen.getByText("Order #12 was cancelled")).toBeTruthy();
    expect(screen.getByText(/Nothing was charged/)).toBeTruthy();
    expect(screen.queryByText(/waiting for your payment/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Pay/ })).toBeNull();
  });
});

describe("after paying online", () => {
  test("a paid Order shows its receipt: amount, channel, time and Xendit reference", () => {
    render(<OrderPlacedView onlinePayments={online} order={order({
      status: "paid", paidById: "xendit", paidByName: "Xendit", paidAt: new Date("2026-11-30T05:00:00Z"),
      onlinePayment: { invoiceId: "inv_1", channel: "GCASH", paidAt: new Date("2026-11-30T05:00:00Z"), amountInCentavos: 35_500 },
    })} />);
    const receipt = screen.getByTestId("payment-receipt");
    expect(receipt.textContent).toContain("₱355");
    expect(receipt.textContent).toContain("GCash via Xendit");
    expect(receipt.textContent).toContain("inv_1");
    expect(screen.getByText(/We received your payment for Order #12/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Pay/ })).toBeNull();
  });

  test("an unpaid one says the payment is not completed and offers Pay now again", () => {
    render(<OrderPlacedView onlinePayments={online} order={order({})} />);
    expect(screen.getByTestId("payment-not-completed")).toBeTruthy();
    expect(screen.getByText(/waiting for your payment/)).toBeTruthy();
    expect(screen.queryByTestId("pending-confirmation")).toBeNull();
    expect(screen.queryByTestId("payment-receipt")).toBeNull();
  });
});
