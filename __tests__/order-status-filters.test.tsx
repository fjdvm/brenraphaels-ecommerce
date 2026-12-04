// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

vi.mock("@/app/(site)/(protected)/profile/orders/actions", () => ({ cancelOrder: vi.fn(), withdrawCancelRequest: vi.fn(), submitOrderFeedback: vi.fn(), markOrderReceived: vi.fn(), payOrderOnline: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { DeliveryBrowser } from "@/components/features/orders/delivery-browser";
import { OrdersBrowser } from "@/components/features/orders/orders-browser";
import type { Delivery } from "@/lib/orders/deliveries";
import type { Order } from "@/lib/orders/orders";

afterEach(cleanup);

const order = (id: number, status: Order["status"]): Order => ({
  id, fulfillmentMethod: "pickup", paymentMethod: "cash-on-delivery", status, subtotalInCentavos: 20_900, deliveryFeeInCentavos: null,
  createdAt: new Date("2026-10-10T06:00:00Z"), lines: [], deliveryAddress: null, paymentProof: null, paidById: null, paidByName: null, paidAt: null,
  deliveryPhotoRemovedAt: null, deliveryPhotoFileId: null, courier: null,
} as unknown as Order);
const entries = (list: [number, Order["status"]][]) => list.map(([id, status]) => ({ order: order(id, status), feedback: null, returnInProgress: false }));
const shown = () => screen.queryAllByRole("heading", { name: /^Order #\d+$/ }).map((h) => h.textContent);
const chips = (group: string) => within(screen.getByRole("group", { name: group })).getAllByRole("button").map((b) => b.textContent);

describe("My orders filter", () => {
  const orders = entries([[6, "placed"], [5, "preparing"], [4, "dispatched"], [3, "delivered"], [2, "received"], [1, "cancelled"]]);

  test("offers Ongoing, Completed, Cancelled, All and Returns, with Ongoing selected and counted", () => {
    render(<OrdersBrowser orders={orders} />);
    expect(chips("Filter orders")).toEqual(["Ongoing3", "Completed2", "Cancelled1", "All6", "Returns"]);
    expect(screen.getByRole("button", { name: /^Ongoing/ }).getAttribute("aria-pressed")).toBe("true");
    expect(shown()).toEqual(["Order #6", "Order #5", "Order #4"]);
  });

  test("each chip shows its own Orders, and All shows every one", () => {
    render(<OrdersBrowser orders={orders} />);
    fireEvent.click(screen.getByRole("button", { name: /^Completed/ }));
    expect(shown()).toEqual(["Order #3", "Order #2"]);
    fireEvent.click(screen.getByRole("button", { name: /^Cancelled/ }));
    expect(shown()).toEqual(["Order #1"]);
    fireEvent.click(screen.getByRole("button", { name: /^All/ }));
    // Five a page: the sixth is on page 2.
    expect(shown()).toEqual(["Order #6", "Order #5", "Order #4", "Order #3", "Order #2"]);
    expect(screen.getByText("Page 1 of 2")).toBeTruthy();
  });

  test("a linked completed Order opens on Completed, its card open", () => {
    render(<OrdersBrowser focusOrderId={2} orders={orders} />);
    expect(screen.getByRole("button", { name: /^Completed/ }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Hide details for Order #2" })).toBeTruthy();
  });

  test("says so when a chip has no Orders", () => {
    render(<OrdersBrowser orders={entries([[1, "delivered"]])} />);
    expect(screen.getByRole("status").textContent).toBe("No orders in this view.");
  });
});

describe("Delivery filter", () => {
  const delivery = (id: number, status: Delivery["status"]): Delivery => ({ id, status, courier: "Lalamove", trackingUrl: "https://share.lalamove.com/?PH1", deliveredAt: null, summary: "Ube Jam × 1" });
  const deliveries = [delivery(4, "dispatched"), delivery(3, "delivered"), delivery(2, "received"), delivery(1, "cancelled")];

  test("opens on Ongoing: only Orders on the way, with Track Order", () => {
    render(<DeliveryBrowser deliveries={deliveries} />);
    expect(chips("Filter deliveries")).toEqual(["Ongoing1", "Completed2", "Cancelled1", "All4"]);
    expect(shown()).toEqual(["Order #4"]);
    expect(screen.getByRole("link", { name: /Track Order/ })).toBeTruthy();
  });

  test("Completed lists delivered and received; Cancelled says so and leads to the Order", () => {
    render(<DeliveryBrowser deliveries={deliveries} />);
    fireEvent.click(screen.getByRole("button", { name: /^Completed/ }));
    expect(shown()).toEqual(["Order #3", "Order #2"]);
    fireEvent.click(screen.getByRole("button", { name: /^Cancelled/ }));
    const card = screen.getByRole("article", { name: "Order #1" });
    expect(within(card).getByText("Cancelled")).toBeTruthy();
    expect(within(card).getByRole("link", { name: /Go to order/ }).getAttribute("href")).toBe("/profile/orders?order=1");
  });

  test("says so when a chip has no deliveries", () => {
    render(<DeliveryBrowser deliveries={[delivery(1, "delivered")]} />);
    expect(screen.getByRole("status").textContent).toBe("No deliveries in this view.");
  });
});
