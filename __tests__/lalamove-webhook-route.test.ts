import { beforeEach, describe, expect, test, vi } from "vitest";

const apply = vi.fn();
const signal = vi.fn();
const ordersChanged = vi.fn();

vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/lib/couriers/lalamove", () => ({ lalamoveConfig: () => ({ apiKey: "key" }), createLalamoveClient: () => ({}) }));
vi.mock("@/lib/db", () => ({ getDatabase: () => ({}) }));
vi.mock("@/lib/orders/lalamove-booking", () => ({ applyLalamoveEvent: (...args: unknown[]) => apply(...args) }));
vi.mock("@/lib/notifications/staff-signal", () => ({ scheduleStaffSignal: (kind: string) => signal(kind) }));
vi.mock("@/lib/orders/staff-signal", () => ({ scheduleOrdersChanged: () => ordersChanged() }));
vi.mock("@/lib/orders/orders", () => ({ createOrderStore: () => ({ customerIdForOrder: vi.fn() }) }));
vi.mock("@/lib/orders/stock-reservations", () => ({ createStockReservations: () => ({ sendPending: vi.fn() }) }));

const { POST } = await import("../app/api/webhooks/lalamove/route");

const event = () => new Request("https://shop.test/api/webhooks/lalamove", {
  method: "POST", body: JSON.stringify({ apiKey: "key", data: { order: { orderId: "LL1" } } }),
});

describe("Lalamove webhook", () => {
  beforeEach(() => { apply.mockReset(); signal.mockReset(); ordersChanged.mockReset(); });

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
});
