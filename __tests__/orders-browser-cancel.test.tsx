// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

vi.mock("@/app/(site)/(protected)/profile/orders/actions", () => ({ submitOrderFeedback: vi.fn(), cancelOrder: vi.fn(), withdrawCancelRequest: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { OrdersBrowser } from "@/components/features/orders/orders-browser";
import type { Order } from "@/lib/orders/orders";

afterEach(cleanup);

const order = (status: Order["status"]): Order => ({
  id: 1,
  fulfillmentMethod: "delivery",
  paymentMethod: "cash-on-delivery",
  status,
  subtotalInCentavos: 20_900,
  deliveryFeeInCentavos: 100,
  createdAt: new Date("2026-10-10T06:00:00Z"),
  lines: [],
  deliveryAddress: null,
  paymentProof: null,
  paidById: null,
  paidByName: null,
  paidAt: null,
  deliveryPhotoRemovedAt: null, deliveryPhotoFileId: null, courier: null,
});

describe("cancelling from My orders", () => {
  // Owner's decision, 2026-12-06: To pay cancels at once, To ship asks a Manager, To receive onward cannot be cancelled.
  test.each([
    ["placed", "Cancel order"],
    ["confirmed", "Request cancellation"],
    ["preparing", "Request cancellation"],
  ] as const)("a %s Cash on Delivery Order offers %s", (status, label) => {
    render(<OrdersBrowser focusOrderId={1} orders={[{ order: order(status), feedback: null, returnInProgress: false }]} />);
    expect(screen.getByRole("button", { name: label })).toBeTruthy();
  });

  test.each(["dispatched", "delivered"] as const)("a %s Order offers no way to cancel", (status) => {
    render(<OrdersBrowser focusOrderId={1} orders={[{ order: order(status), feedback: null, returnInProgress: false }]} />);
    expect(screen.queryByRole("button", { name: /cancel order|request cancellation/i })).toBeNull();
    expect(screen.queryByText(/rider already has your order/i)).toBeNull();
  });

  test("a dispatched Order with a waiting request still shows its status", () => {
    render(<OrdersBrowser orders={[{ order: order("dispatched"), feedback: null, returnInProgress: false, cancellation: { status: "waiting-manager", reason: null, declineReason: null } } as never]} />);
    expect(screen.getByText(/Cancellation requested/)).toBeTruthy();
  });

  test("a cancelled Order shows the reason the shop recorded", () => {
    render(<OrdersBrowser focusOrderId={1} orders={[{ order: order("cancelled"), feedback: null, returnInProgress: false, cancellation: { status: "cancelled", reason: "Customer unreachable", declineReason: null } }]} />);
    expect(screen.getByText("Order cancelled.")).toBeTruthy();
    expect(screen.getByText("Reason: Customer unreachable")).toBeTruthy();
  });

  test("an Order cancelled before preparing shows its saved reason", () => {
    render(<OrdersBrowser focusOrderId={1} orders={[{ order: { ...order("cancelled"), cancelReason: "We don't deliver to that area yet" }, feedback: null, returnInProgress: false }]} />);
    expect(screen.getByText("Order cancelled.")).toBeTruthy();
    expect(screen.getByText("Reason: We don't deliver to that area yet")).toBeTruthy();
  });

  test("the Cancelled tab shows how many Orders were cancelled", () => {
    render(<OrdersBrowser orders={[{ order: order("cancelled"), feedback: null, returnInProgress: false }, { order: { ...order("preparing"), id: 2 }, feedback: null, returnInProgress: false }]} />);
    expect(screen.getByRole("button", { name: /^Cancelled/ }).textContent).toBe("Cancelled1");
  });
});
