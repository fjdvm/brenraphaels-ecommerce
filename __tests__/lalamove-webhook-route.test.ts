import { beforeEach, describe, expect, test, vi } from "vitest";

const apply = vi.fn();
const closeRejected = vi.fn();
const signal = vi.fn();
const ordersChanged = vi.fn();

vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/lib/couriers/lalamove", () => ({ lalamoveConfig: () => ({ apiKey: "key" }), createLalamoveClient: () => ({}) }));
vi.mock("@/lib/db", () => ({ getDatabase: () => ({}) }));
vi.mock("@/lib/orders/lalamove-booking", () => ({ applyLalamoveEvent: (...args: unknown[]) => apply(...args) }));
vi.mock("@/lib/orders/lalamove-stale", () => ({ closeRejectedBooking: (...args: unknown[]) => closeRejected(...args) }));
vi.mock("@/lib/notifications/staff-signal", () => ({ scheduleStaffSignal: (kind: string) => signal(kind) }));
vi.mock("@/lib/orders/staff-signal", () => ({ scheduleOrdersChanged: () => ordersChanged() }));
vi.mock("@/lib/orders/orders", () => ({ createOrderStore: () => ({ customerIdForOrder: vi.fn() }) }));
vi.mock("@/lib/orders/stock-reservations", () => ({ createStockReservations: () => ({ sendPending: vi.fn() }) }));

const { POST } = await import("../app/api/webhooks/lalamove/route");

const event = (body: object = { apiKey: "key", data: { order: { orderId: "LL1" } } }) => new Request("https://shop.test/api/webhooks/lalamove", {
  method: "POST", body: JSON.stringify(body),
});

describe("Lalamove webhook", () => {
  beforeEach(() => { vi.spyOn(console, "info").mockImplementation(() => {}); closeRejected.mockReset(); closeRejected.mockResolvedValue(null); apply.mockReset(); signal.mockReset(); ordersChanged.mockReset(); });

  test.each([{ released: true }, { failed: true }])("a booking that ended with no rider, or a failed delivery, signals CREOMS's Delivery alerts (epic-crms#920)", async (outcome) => {
    apply.mockResolvedValue({ kind: "updated", orderId: 7, riderChanged: false, delivered: false, released: false, ...outcome });
    expect((await POST(event())).status).toBe(200);
    expect(signal).toHaveBeenCalledWith("Delivery");
    expect(ordersChanged).toHaveBeenCalled();
  });

  test("an ordinary status update sends no staff signal", async () => {
    apply.mockResolvedValue({ kind: "updated", orderId: 7, riderChanged: true, delivered: false, released: false });
    await POST(event());
    expect(signal).not.toHaveBeenCalled();
  });

  test("REJECTED with our key closes the dead booking at once, without the ordinary read-back", async () => {
    closeRejected.mockResolvedValue({ kind: "updated", orderId: 7, riderChanged: false, delivered: false, released: true });
    const response = await POST(event({ apiKey: "key", eventType: "ORDER_STATUS_CHANGED", data: { order: { orderId: "LL1", status: "REJECTED" } } }));
    expect(response.status).toBe(200);
    expect(closeRejected).toHaveBeenCalledWith(expect.anything(), expect.anything(), "LL1", "REJECTED");
    expect(apply).not.toHaveBeenCalled();
    expect(signal).toHaveBeenCalledWith("Delivery");
  });

  test("REJECTED without our key is only read back, never acted on", async () => {
    apply.mockResolvedValue({ kind: "updated", orderId: 7, riderChanged: false, delivered: false, released: false });
    await POST(event({ data: { order: { orderId: "LL1", status: "REJECTED" } } }));
    expect(closeRejected).not.toHaveBeenCalled();
    expect(apply).toHaveBeenCalled();
  });

  test("when the booking is not one to close, the webhook applies as usual", async () => {
    apply.mockResolvedValue({ kind: "updated", orderId: 7, riderChanged: false, delivered: false, released: false });
    await POST(event({ apiKey: "key", data: { order: { orderId: "LL1", status: "REJECTED" } } }));
    expect(closeRejected).toHaveBeenCalled();
    expect(apply).toHaveBeenCalled();
  });
});
