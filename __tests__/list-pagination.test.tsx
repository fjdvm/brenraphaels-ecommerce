// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

vi.mock("@/app/(site)/(protected)/profile/orders/actions", () => ({ submitOrderFeedback: vi.fn(), cancelOrder: vi.fn(), withdrawCancelRequest: vi.fn(), payOrderOnline: vi.fn(), submitPaymentProof: vi.fn() }));

import { DeliveryList } from "@/components/features/orders/delivery-list";
import { OrdersBrowser } from "@/components/features/orders/orders-browser";
import { ListPagination } from "@/components/ui/list-pagination";
import type { Delivery } from "@/lib/orders/deliveries";
import type { Order } from "@/lib/orders/orders";
import { pageOf, paginate } from "@/lib/pagination";

afterEach(cleanup);

const order = (id: number, status: Order["status"] = "delivered"): Order => ({
  id, fulfillmentMethod: "pickup", paymentMethod: "cash-on-delivery", status, subtotalInCentavos: 20_900, deliveryFeeInCentavos: null,
  createdAt: new Date("2026-10-10T06:00:00Z"), lines: [], deliveryAddress: null, paymentProof: null, paidById: null, paidByName: null,
  paidAt: null, deliveryPhotoRemovedAt: null, deliveryPhotoFileId: null, courier: null,
});
const entries = (ids: number[], status?: Order["status"]) => ids.map((id) => ({ order: order(id, status), feedback: null, returnInProgress: false }));
const range = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, i) => from - i);
const shownOrders = () => screen.getAllByRole("heading", { name: /^Order #\d+$/ }).map((h) => h.textContent);

describe("paginate and pageOf", () => {
  test("slices a page, holds a page past the end on the last one, and finds an item's page", () => {
    expect(paginate([1, 2, 3, 4, 5, 6], 2, 5)).toEqual({ page: 2, pageCount: 2, firstIndex: 5, items: [6] });
    expect(paginate([1, 2], 9, 5).page).toBe(1);
    expect(pageOf(5, 5)).toBe(2);
    expect(pageOf(-1, 5)).toBe(1);
  });
});

describe("ListPagination", () => {
  test("is hidden when everything fits on one page", () => {
    const { container } = render(<ListPagination firstIndex={0} label="Orders pages" onPage={vi.fn()} page={1} pageCount={1} shown={3} total={3} />);
    expect(container.innerHTML).toBe("");
  });

  test("Previous is off on the first page, Next on the last", () => {
    const onPage = vi.fn();
    render(<ListPagination firstIndex={0} label="Orders pages" onPage={onPage} page={1} pageCount={2} shown={5} total={6} />);
    const nav = screen.getByRole("navigation", { name: "Orders pages" });
    expect(within(nav).getByText("Showing 1–5 of 6")).toBeTruthy();
    expect((within(nav).getByRole("button", { name: "Previous" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(nav).getByRole("button", { name: "Next" }));
    expect(onPage).toHaveBeenCalledWith(2);
  });
});

describe("My orders pages", () => {
  test("shows five Orders a page and turns to the next", () => {
    render(<OrdersBrowser orders={entries(range(7, 1), "preparing")} />);
    expect(shownOrders()).toEqual(["Order #7", "Order #6", "Order #5", "Order #4", "Order #3"]);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(shownOrders()).toEqual(["Order #2", "Order #1"]);
    expect(screen.getByText("Page 2 of 2")).toBeTruthy();
  });

  test("a filter chip goes back to page 1", () => {
    render(<OrdersBrowser orders={[...entries(range(12, 7)), ...entries(range(6, 1), "cancelled")]} />);
    fireEvent.click(screen.getByRole("button", { name: /^All/ }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: /^Cancelled/ }));
    expect(shownOrders()).toEqual(["Order #6", "Order #5", "Order #4", "Order #3", "Order #2"]);
    expect(screen.getByText("Page 1 of 2")).toBeTruthy();
  });

  test("a linked Order on page 2 opens on page 2", () => {
    render(<OrdersBrowser focusOrderId={1} orders={entries(range(7, 1))} />);
    expect(shownOrders()).toEqual(["Order #2", "Order #1"]);
  });
});

describe("Delivery pages", () => {
  const delivery = (id: number): Delivery => ({ id, status: "dispatched", courier: "Lalamove", trackingUrl: "https://share.lalamove.com/?PH123", deliveredAt: null, summary: "Ube Powder × 1" });

  test("shows ten deliveries a page", () => {
    render(<DeliveryList deliveries={range(12, 1).map(delivery)} />);
    expect(within(screen.getByRole("list", { name: "Deliveries" })).getAllByRole("listitem")).toHaveLength(10);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(within(screen.getByRole("list", { name: "Deliveries" })).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText("Showing 11–12 of 12")).toBeTruthy();
  });
});
