// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";

import { DeliveriesSkeleton, DeliveryMapSkeleton } from "@/components/features/customer/skeletons";
import { DeliveryList } from "@/components/features/orders/delivery-list";
import { BackToDeliveries, statusLine, TrackOrder } from "@/components/features/orders/track-order";
import type { CustomerDelivery } from "@/lib/orders/customer-delivery";
import DeliveryLoading from "@/app/(site)/(protected)/profile/delivery/loading";
import TrackOrderLoading from "@/app/(site)/(protected)/profile/delivery/[id]/loading";
import type { Delivery } from "@/lib/orders/deliveries";

afterEach(cleanup);

// Leaflet needs a real browser; the page passes the map its points, which is what is checked here.
vi.mock("next/dynamic", () => ({ default: () => (props: { title: string; route: { approximate: boolean } | null }) =>
  <div role="img" aria-label={props.title} data-approximate={String(props.route?.approximate ?? "none")} /> }));

const delivery = (overrides: Partial<Delivery> = {}): Delivery => ({
  id: 38, status: "dispatched", courier: "Lalamove", trackingUrl: "https://share.lalamove.com/?PH123", deliveredAt: null,
  summary: "120 Mesh Ube Powder · 100g × 1", ...overrides,
});

describe("the Delivery list", () => {
  test("a card on the way has Track Order to its map; a delivered or received card has Go to order instead", () => {
    render(<DeliveryList deliveries={[
      delivery(),
      delivery({ id: 39, status: "delivered", deliveredAt: new Date("2026-11-20T06:00:00Z") }),
      delivery({ id: 40, status: "received", courier: "Grab" }),
    ]} />);
    const onTheWay = screen.getByRole("article", { name: "Order #38" });
    expect(within(onTheWay).getByText("Out for delivery")).toBeTruthy();
    expect(within(onTheWay).getByRole("link", { name: "Track Order" }).getAttribute("href")).toBe("/profile/delivery/38");
    expect(within(onTheWay).queryByRole("link", { name: /Go to order/ })).toBeNull();
    expect(within(onTheWay).getByText("120 Mesh Ube Powder · 100g × 1")).toBeTruthy();

    const delivered = screen.getByRole("article", { name: "Order #39" });
    expect(within(delivered).getByRole("link", { name: /Go to order/ }).getAttribute("href")).toBe("/profile/orders?order=39");
    expect(within(delivered).queryByRole("link", { name: "Track Order" })).toBeNull();
    expect(within(delivered).getByText(/^Delivered Nov 20, 2026/)).toBeTruthy();

    const received = screen.getByRole("article", { name: "Order #40" });
    expect(within(received).getByText("Received")).toBeTruthy();
    expect(within(received).getByRole("link", { name: /Go to order/ }).getAttribute("href")).toBe("/profile/orders?order=40");
  });
});

const details = (overrides: Partial<CustomerDelivery> = {}): CustomerDelivery => ({
  ...delivery(), courierStatus: "PICKED_UP", live: true, liveMapUrl: null,
  lines: [{ product: "Ube Jam", size: "250g", quantity: 2, priceInCentavos: 25000 }],
  subtotalInCentavos: 50000, deliveryFeeInCentavos: 9000, discountInCentavos: 0, totalInCentavos: 59000,
  paymentMethod: "gcash", paid: true, address: "10 Main St, San Jose, Antipolo, Rizal",
  shop: { lat: 14.56, lng: 121.16 }, dropOff: { lat: 14.6, lng: 121.1 },
  rider: { name: "Juan Dela Cruz", phone: "09171234567", plate: "ABC 1234", photo: "https://img.lalamove.com/r.jpg", location: { lat: 14.58, lng: 121.13, updatedAt: "2026-12-01T03:00:00Z" } },
  route: { line: [[14.58, 121.13], [14.6, 121.1]], distanceMeters: 5200, durationSeconds: 900, approximate: false },
  distanceMeters: 5200, proofOfDeliveryUrl: null,
  timeline: [
    { key: "placed", label: "Order placed", at: "2026-12-01T01:00:00Z", done: true },
    { key: "delivered", label: "Delivered", at: null, done: false },
  ],
  ...overrides,
});

describe("Track Order (#842)", () => {
  test("shows the shop's own map, the status, the rider with Call rider, and the Order", () => {
    render(<TrackOrder delivery={details()} />);
    expect(screen.getByRole("img", { name: "Map of the delivery for Order #38" }).getAttribute("data-approximate")).toBe("false");
    expect(screen.queryByTitle(/Live delivery map/)).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Your rider is on the way to you");
    expect(screen.getByText(/about 15 min · 5\.2 km/)).toBeTruthy();
    const rider = screen.getByRole("region", { name: "Your rider" });
    expect(within(rider).getByText("Juan Dela Cruz")).toBeTruthy();
    expect(within(rider).getByText("Plate ABC 1234")).toBeTruthy();
    expect(within(rider).getByRole("img", { name: "Photo of Juan Dela Cruz" })).toBeTruthy();
    expect(within(rider).getByRole("link", { name: /Call rider/ }).getAttribute("href")).toBe("tel:09171234567");
    const order = screen.getByRole("region", { name: "Your order" });
    expect(within(order).getByText("Ube Jam · 250g × 2")).toBeTruthy();
    expect(within(order).getByText("Paid online")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Open in Lalamove/ }).getAttribute("target")).toBe("_blank");
  });

  test("a plain Deliveries link sits above the heading, on the page and while it loads", () => {
    render(<BackToDeliveries />);
    expect(screen.getByRole("link", { name: "Deliveries" }).getAttribute("href")).toBe("/profile/delivery");
    expect(renderToStaticMarkup(<TrackOrderLoading />)).toMatch(/href="\/profile\/delivery"[^>]*>.*Deliveries<\/a>/);
    expect(renderToStaticMarkup(<TrackOrderLoading />)).not.toContain(">Delivery<");
  });

  test("while a Lalamove booking runs, the map is Lalamove's own live page, with no Refresh (owner's decision, 2026-12-02)", () => {
    render(<TrackOrder delivery={details({ liveMapUrl: "https://share.lalamove.com/?PH123" })} />);
    const live = screen.getByTitle("Live delivery map for Order #38") as HTMLIFrameElement;
    expect(live.getAttribute("src")).toBe("https://share.lalamove.com/?PH123");
    expect(live.getAttribute("sandbox")).toBe("allow-scripts allow-same-origin allow-popups");
    expect(live.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(screen.queryByRole("img", { name: /Map of the delivery/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Refresh/ })).toBeNull();
    expect(screen.getByText(/Live map from Lalamove/)).toBeTruthy();
  });

  test("without a live page, the shop's road map shows and says when the route is approximate", () => {
    render(<TrackOrder delivery={details({ route: { line: [[14.56, 121.16], [14.6, 121.1]], distanceMeters: null, durationSeconds: null, approximate: true } })} />);
    expect(screen.queryByTitle(/Live delivery map/)).toBeNull();
    expect(screen.getByRole("img", { name: /Map of the delivery/ }).getAttribute("data-approximate")).toBe("true");
    expect(screen.getByText(/Approximate route/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Refresh/ })).toBeNull();
  });

  test("before a rider is assigned it says so, and once delivered offers Go to order and the proof of delivery", () => {
    render(<TrackOrder delivery={details({ rider: null, courierStatus: "ASSIGNING_DRIVER" })} />);
    expect(screen.getByRole("status").textContent).toBe("Finding you a rider");
    expect(screen.getByText(/A rider will show here/)).toBeTruthy();
    cleanup();
    render(<TrackOrder delivery={details({ status: "delivered", courierStatus: "COMPLETED", proofOfDeliveryUrl: "https://img.lalamove.com/pod.jpg" })} />);
    expect(screen.getByRole("link", { name: /Go to order/ }).getAttribute("href")).toBe("/profile/orders?order=38");
    expect(screen.getByRole("img", { name: "Proof of delivery for Order #38" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Call rider/ })).toBeNull();
  });

  test("a manual booking reads in plain words", () => {
    expect(statusLine({ status: "dispatched", courierStatus: null, courier: "Grab" })).toBe("On the way with Grab");
  });
});

describe("instant navigation", () => {
  test("both Delivery pages show their heading and skeleton at once while data loads", () => {
    const list = renderToStaticMarkup(<DeliveryLoading />);
    expect(list).toContain(">Delivery<");
    expect(list).toContain(renderToStaticMarkup(<DeliveriesSkeleton />));
    const map = renderToStaticMarkup(<TrackOrderLoading />);
    expect(map).toContain(">Track Order<");
    expect(map).toContain(renderToStaticMarkup(<DeliveryMapSkeleton />));
  });
});
