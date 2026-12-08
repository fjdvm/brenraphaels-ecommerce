// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/(site)/(protected)/profile/orders/actions", () => ({ markOrderReceived: vi.fn(), submitOrderFeedback: vi.fn() }));

import { OrdersBrowser } from "@/components/features/orders/orders-browser";
import type { Order, OrderStatus } from "@/lib/orders/orders";

afterEach(cleanup);

const order = (status: OrderStatus, deliveryPhotoFileId: string | null): Order => ({
  id: 7,
  fulfillmentMethod: "delivery",
  paymentMethod: "cash-on-delivery",
  status,
  subtotalInCentavos: 20_900,
  deliveryFeeInCentavos: 5_000,
  createdAt: new Date("2026-10-10T06:00:00Z"),
  lines: [],
  deliveryAddress: null,
  paymentProof: null,
  paidById: null,
  paidByName: null,
  paidAt: null,
  deliveryPhotoRemovedAt: null,
  deliveryPhotoFileId,
  courier: null,
});

function openOrder(status: OrderStatus, deliveryPhotoFileId: string | null) {
  render(<OrdersBrowser focusOrderId={7} orders={[{ order: order(status, deliveryPhotoFileId), feedback: null, returnInProgress: false }]} />);
}

describe("Delivery photo on the Order card", () => {
  test.each<OrderStatus>(["delivered", "received"])("shows the photo on a %s Order that has one", (status) => {
    openOrder(status, "file-1");
    const photo = screen.getByRole("img", { name: "Delivery photo for Order #7" });
    expect(photo.getAttribute("src")).toBe("/api/orders/7/delivery-photo");
    expect(screen.queryByText("No photo")).toBeNull();
  });

  test("opens the whole photo, uncropped, in the viewer once it has loaded", () => {
    openOrder("delivered", "file-1");
    fireEvent.load(screen.getByRole("img", { name: "Delivery photo for Order #7" }));
    fireEvent.click(screen.getByRole("button", { name: "Enlarge Delivery photo" }));
    const viewer = screen.getByRole("dialog", { name: "Delivery photo" });
    expect(viewer.querySelector('img[src="/api/orders/7/delivery-photo"]')?.className).toContain("object-contain");
  });

  test.each<OrderStatus>(["delivered", "received"])("shows No photo on a %s Order that never had one", (status) => {
    openOrder(status, null);
    expect(screen.getByText("No photo")).toBeTruthy();
    expect(screen.queryByText("The Delivery photo was removed.")).toBeNull();
    expect(screen.queryByRole("img", { name: /Delivery photo/ })).toBeNull();
  });

  test.each<OrderStatus>(["delivered", "received"])("says the Delivery photo was removed on a %s Order after retention", (status) => {
    render(<OrdersBrowser focusOrderId={7} orders={[{
      order: { ...order(status, null), deliveryPhotoRemovedAt: new Date("2026-10-25T06:00:00Z") },
      feedback: null,
      returnInProgress: false,
    }]} />);
    expect(screen.getByText("The Delivery photo was removed.")).toBeTruthy();
    expect(screen.queryByText("No photo")).toBeNull();
    expect(screen.queryByRole("img", { name: /Delivery photo/ })).toBeNull();
  });

  test.each<OrderStatus>(["dispatched", "cancelled"])("shows nothing on a %s Order", (status) => {
    openOrder(status, null);
    expect(screen.queryByText("No photo")).toBeNull();
    expect(screen.queryByRole("img", { name: /Delivery photo/ })).toBeNull();
  });

  test("an Order Lalamove delivered shows Lalamove's proof of delivery in place of a Staff photo", () => {
    render(<OrdersBrowser focusOrderId={7} orders={[{ order: { ...order("delivered", null), courierProofOfDelivery: true }, feedback: null, returnInProgress: false }]} />);
    expect(screen.getByText("Proof of delivery · Lalamove")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Lalamove proof of delivery for Order #7" }).getAttribute("src")).toBe("/api/orders/7/delivery-photo");
    expect(screen.queryByText("No photo")).toBeNull();
  });

  test("a Staff photo wins over Lalamove's proof", () => {
    render(<OrdersBrowser focusOrderId={7} orders={[{ order: { ...order("delivered", "file-1"), courierProofOfDelivery: true }, feedback: null, returnInProgress: false }]} />);
    expect(screen.getByRole("img", { name: "Delivery photo for Order #7" })).toBeTruthy();
    expect(screen.queryByText("Proof of delivery · Lalamove")).toBeNull();
  });

  test("replaces the image with a notice when the photo cannot be loaded", () => {
    openOrder("delivered", "file-1");
    fireEvent.error(screen.getByRole("img", { name: "Delivery photo for Order #7" }));
    expect(screen.queryByRole("img", { name: /Delivery photo/ })).toBeNull();
    expect(screen.getByText("Photo unavailable")).toBeTruthy();
  });
});

describe("Courier and Track panel on the Order card", () => {
  const withCourier = (status: OrderStatus, trackingUrl: string | null) => render(<OrdersBrowser focusOrderId={7} orders={[{
    order: { ...order(status, null), courier: { name: "Lalamove", trackingUrl } as never }, feedback: null, returnInProgress: false }]} />);

  test("a dispatched Order names the courier and links to the booking", () => {
    withCourier("dispatched", "https://share.lalamove.com/x");
    expect(screen.getByText("Lalamove", { selector: "dd" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Track Order" }).getAttribute("href")).toBe("/profile/delivery/7");
    expect(screen.getByRole("link", { name: "Open in Lalamove" }).getAttribute("href")).toBe("https://share.lalamove.com/x");
  });

  test("no Track button without a link", () => {
    withCourier("dispatched", null);
    expect(screen.queryByRole("link", { name: "Track Order" })).toBeNull();
  });

  test("a delivered Order says who delivered and shows no Track panel", () => {
    withCourier("delivered", "https://share.lalamove.com/x");
    expect(screen.getByText("Delivered · Lalamove")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Track your delivery" })).toBeNull();
  });

  test("the Delivery photo shows a placeholder at once and the picture once it loads", () => {
    openOrder("delivered", "file-1");
    expect(screen.getByTestId("delivery-photo-loading")).toBeTruthy();
    fireEvent.load(screen.getByRole("img", { name: "Delivery photo for Order #7" }));
    expect(screen.queryByTestId("delivery-photo-loading")).toBeNull();
  });
});
