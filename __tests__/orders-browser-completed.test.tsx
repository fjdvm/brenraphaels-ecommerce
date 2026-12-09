// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

vi.mock("@/app/(site)/(protected)/profile/orders/actions", () => ({ submitOrderFeedback: vi.fn(), markOrderReceived: vi.fn(), cancelOrder: vi.fn(), withdrawCancelRequest: vi.fn(), payOrderOnline: vi.fn(), submitPaymentProof: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { OrdersBrowser } from "@/components/features/orders/orders-browser";
import type { Order } from "@/lib/orders/orders";
import type { CustomerReturn } from "@/lib/returns/customer-reads";
import type { ReturnOffer } from "@/lib/returns/return-offers";

afterEach(cleanup);

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3600e3);

const order = (patch: Partial<Order> = {}): Order => ({
  id: 5649,
  fulfillmentMethod: "delivery",
  paymentMethod: "gcash",
  status: "delivered",
  subtotalInCentavos: 219_000,
  deliveryFeeInCentavos: 14_400,
  createdAt: hoursAgo(3),
  deliveredAt: hoursAgo(2),
  lines: [],
  deliveryAddress: null,
  paymentProof: null,
  paidById: "xendit",
  paidByName: "Xendit",
  paidAt: hoursAgo(3),
  deliveryPhotoRemovedAt: null, deliveryPhotoFileId: null, courier: null,
  ...patch,
} as Order);

const offer = (patch: Partial<ReturnOffer> = {}): ReturnOffer => ({
  deliveredAtMs: hoursAgo(2).getTime(),
  windowExtended: false,
  paymentMethod: "gcash",
  lines: [{ id: 1, productName: "120 Mesh Ube Powder", sizeLabel: "100 Grams Pouch", quantity: 10, priceInCentavos: 21_900, imageUrl: null, returnable: true }],
  requested: null,
  declined: null,
  savedRefundDestination: null,
  refundable: true,
  ...patch,
});

const aReturn = (status: CustomerReturn["status"]): CustomerReturn => ({
  id: 301, number: "RMA-301", orderId: 5649, status, reason: "damaged", note: "", amountInCentavos: 219_000,
  preferredResolution: "refund", finalResolution: null, goodsRequired: null, declineReason: null, photoFileIds: [], videoFileId: null,
  refundProofFileId: null, refund: null, refundDestination: null, items: [], requestedAt: hoursAgo(1), refundedAt: null, replacedAt: null,
} as CustomerReturn);

const contactUs = () => screen.queryByRole("link", { name: "Contact us" });

describe("a Completed Order offers only Contact us (owner's decision, 2026-12-09)", () => {
  test("a declined Return completes the Order at once: Contact us, the decline reason and the feedback form, nothing else", () => {
    const declined = { number: "RMA-301", reason: "We could not match the lot code." };
    render(<OrdersBrowser focusOrderId={5649} orders={[{ order: order(), feedback: null, returnInProgress: false, returnOffer: offer({ declined }) }]} returns={[aReturn("declined")]} />);

    expect(screen.getAllByText("Completed").length).toBeGreaterThan(0);
    expect(contactUs()?.getAttribute("href")).toBe("/support/new?order=5649");
    expect(screen.getByText(/We could not match the lot code\./)).toBeTruthy();
    expect(document.getElementById("order-5649-feedback")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /I received my order/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Request a refund/ })).toBeNull();
    expect(screen.queryByText(/Message us about this Order/)).toBeNull();
  });

  test("a closed Return window completes the Order", () => {
    render(<OrdersBrowser focusOrderId={5649} orders={[{ order: order({ deliveredAt: hoursAgo(30) }), feedback: null, returnInProgress: false, returnOffer: offer({ deliveredAtMs: hoursAgo(30).getTime() }) }]} />);

    expect(contactUs()).toBeTruthy();
    expect(screen.queryByRole("button", { name: /I received my order/ })).toBeNull();
    expect(screen.queryByText(/Refund window closed/)).toBeNull();
  });

  test("a refunded Return completes the Order", () => {
    render(<OrdersBrowser focusOrderId={5649} orders={[{ order: order(), feedback: null, returnInProgress: false, returnOffer: offer() }]} returns={[aReturn("refunded")]} />);

    expect(contactUs()).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Request a refund/ })).toBeNull();
  });

  test("an Order the Customer marked received shows Contact us", () => {
    render(<OrdersBrowser focusOrderId={5649} orders={[{ order: order({ status: "received" }), feedback: null, returnInProgress: false }]} />);

    expect(contactUs()).toBeTruthy();
  });
});

describe("a Delivered Order keeps its actions", () => {
  test("inside the window: I received my order, Request a refund and Message us, no Contact us", () => {
    render(<OrdersBrowser focusOrderId={5649} orders={[{ order: order(), feedback: null, returnInProgress: false, returnOffer: offer() }]} />);

    expect(screen.getByRole("button", { name: /I received my order/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Request a refund/ })).toBeTruthy();
    expect(screen.getByText(/Message us about this Order/)).toBeTruthy();
    expect(contactUs()).toBeNull();
  });

  test("a Return still waiting keeps the Order Delivered after the window closes", () => {
    render(<OrdersBrowser focusOrderId={5649} orders={[{ order: order({ deliveredAt: hoursAgo(30) }), feedback: null, returnInProgress: true, returnOffer: offer({ deliveredAtMs: hoursAgo(30).getTime(), requested: { id: 301, number: "RMA-301" } }) }]} returns={[aReturn("requested")]} />);

    expect(screen.getAllByText("Delivered").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Cancel return" })).toBeTruthy();
    expect(contactUs()).toBeNull();
  });
});
