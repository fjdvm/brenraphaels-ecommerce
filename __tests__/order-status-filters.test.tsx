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
  const orders = entries([[7, "placed"], [6, "paid"], [5, "preparing"], [4, "dispatched"], [3, "delivered"], [2, "received"], [1, "cancelled"]]);

  test("offers Ongoing, To pay, To ship, To receive, Delivered, Completed, To rate, Failed, Cancelled, Refunds and All, opening on Ongoing", () => {
    render(<OrdersBrowser orders={orders} />);
    expect(chips("Filter orders")).toEqual(["Ongoing4", "To pay1", "To ship2", "To receive1", "Delivered", "Completed2", "To rate2", "Failed", "Cancelled1", "Refunds", "All7"]);
    expect(screen.getByRole("button", { name: /^Ongoing/ }).getAttribute("aria-pressed")).toBe("true");
    expect(shown()).toEqual(["Order #7", "Order #6", "Order #5", "Order #4"]);
  });

  test("a failed delivery lists only under Failed, and the page opens there when nothing else is ongoing", () => {
    const failed = { ...entries([[2, "dispatched"]])[0], failedDelivery: { message: "We will call you.", reason: "Wrong address" } };
    render(<OrdersBrowser orders={[failed, ...entries([[1, "delivered"]])]} />);
    expect(chips("Filter orders")[0]).toBe("Ongoing");
    expect(screen.getByRole("button", { name: /^Failed/ }).getAttribute("aria-pressed")).toBe("true");
    expect(shown()).toEqual(["Order #2"]);
  });

  test("each chip shows its own Orders, and All shows every one", () => {
    render(<OrdersBrowser orders={orders} />);
    fireEvent.click(screen.getByRole("button", { name: /^To ship/ }));
    expect(shown()).toEqual(["Order #6", "Order #5"]);
    fireEvent.click(screen.getByRole("button", { name: /^Completed/ }));
    expect(shown()).toEqual(["Order #3", "Order #2"]);
    fireEvent.click(screen.getByRole("button", { name: /^Cancelled/ }));
    expect(shown()).toEqual(["Order #1"]);
    fireEvent.click(screen.getByRole("button", { name: /^All/ }));
    // Five a page: the rest are on page 2.
    expect(shown()).toEqual(["Order #7", "Order #6", "Order #5", "Order #4", "Order #3"]);
    expect(screen.getByText("Page 1 of 2")).toBeTruthy();
  });

  test("To rate lists completed Orders without a rating, their cards open; Completed keeps rated and unrated", () => {
    const rated = { ...entries([[3, "delivered"]])[0], feedback: { rating: 5, comment: "", createdAt: new Date() } };
    render(<OrdersBrowser orders={[rated, ...entries([[2, "received"], [1, "cancelled"]])]} />);
    expect(chips("Filter orders")).toContain("To rate1");
    fireEvent.click(screen.getByRole("button", { name: /^To rate/ }));
    expect(shown()).toEqual(["Order #2"]);
    expect(screen.getByRole("button", { name: "Hide details for Order #2" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Completed/ }));
    expect(shown()).toEqual(["Order #3", "Order #2"]);
  });

  test("a dispatched Order with an open failed delivery is under Failed, with the shop's message", () => {
    const failed = { ...entries([[1, "dispatched"]])[0], failedDelivery: { message: "We will call you to rebook.", reason: "Wrong address" } };
    render(<OrdersBrowser orders={[failed]} />);
    expect(chips("Filter orders")).toContain("Failed1");
    fireEvent.click(screen.getByRole("button", { name: /^Failed/ }));
    expect(shown()).toEqual(["Order #1"]);
    // Ongoing opened its newest Order, this one, so the card is already open.
    expect(screen.getByRole("region", { name: "Delivery attempt failed" }).textContent).toContain("We will call you to rebook.");
  });

  test("a linked completed Order without a rating opens on To rate, its card open", () => {
    render(<OrdersBrowser focusOrderId={2} orders={orders} />);
    expect(screen.getByRole("button", { name: /^To rate/ }).getAttribute("aria-pressed")).toBe("true");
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

  test("opens on To receive: only Orders on the way, with Track Order", () => {
    render(<DeliveryBrowser deliveries={deliveries} />);
    expect(chips("Filter deliveries")).toEqual(["To receive1", "Failed", "Completed2", "Cancelled1", "All4"]);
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

  test("a delivery with an open failed attempt is under Failed", () => {
    render(<DeliveryBrowser deliveries={[{ ...delivery(5, "dispatched"), failedOpen: true }]} />);
    expect(chips("Filter deliveries")).toEqual(["To receive", "Failed1", "Completed", "Cancelled", "All1"]);
    fireEvent.click(screen.getByRole("button", { name: /^Failed/ }));
    expect(shown()).toEqual(["Order #5"]);
  });

  test("says so when a chip has no deliveries", () => {
    render(<DeliveryBrowser deliveries={[delivery(1, "delivered")]} />);
    fireEvent.click(screen.getByRole("button", { name: /^To receive/ }));
    expect(screen.getByRole("status").textContent).toBe("No deliveries in this view.");
  });
});
