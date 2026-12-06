import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { mintCreomsCredential } from "@/lib/orders/creoms-credential";

const { advance, declineCancel, refundCancelledOrder, existing, sendOrderCancelledEmail } = vi.hoisted(() => ({
  advance: vi.fn(),
  declineCancel: vi.fn(),
  refundCancelledOrder: vi.fn(),
  existing: { current: [{ status: "waiting", reason: "Changed my mind" }] as { status: string; reason: string }[] },
  sendOrderCancelledEmail: vi.fn(),
}));

const fakeDb = { select: () => ({ from: () => ({ where: async () => existing.current }) }) };
vi.mock("@/lib/db", () => ({ getDatabase: () => fakeDb }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/lib/orders/orders", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/orders/orders")>(),
  createOrderStore: () => ({ advance, declineCancel, customerEmailForOrder: vi.fn(), customerIdForOrder: vi.fn() }),
}));
vi.mock("@/lib/orders/staff-signal", () => ({ scheduleOrdersChanged: vi.fn() }));
vi.mock("@/lib/email/order-cancelled-email", () => ({ sendOrderCancelledEmail }));
vi.mock("@/lib/refunds/cancellation-refund", () => ({ refundCancelledOrder }));
vi.mock("@/lib/refunds/internal-http", () => ({ liveRefundDeps: () => ({}) }));
vi.mock("@/lib/refunds/store", () => ({ toRefundView: (refund: { id: string }) => ({ id: refund.id }) }));

const requestId = "33333333-3333-4333-8333-333333333333";
const manager = { staffId: "mara", staffName: "Mara Manager" };
const ctx = { params: Promise.resolve({ id: "7" }) };
function post(body: object) {
  return new Request("https://shop.test/api/internal/orders/7/cancel-request", {
    method: "POST", headers: { Authorization: `Bearer ${mintCreomsCredential()}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
}

beforeAll(() => { process.env.CREOMS_SERVICE_SECRET = "x".repeat(40); });
beforeEach(() => { existing.current = [{ status: "waiting", reason: "Changed my mind" }]; });
afterEach(() => { vi.clearAllMocks(); });

describe("a Manager deciding a Customer's To ship cancel request", () => {
  test("approving a paid Order cancels it and refunds it through Xendit, named after the Manager", async () => {
    advance.mockResolvedValue({ id: 7, status: "cancelled", paidAt: new Date() });
    refundCancelledOrder.mockResolvedValue({ id: "refund-1" });
    const { POST } = await import("@/app/api/internal/orders/[id]/cancel-request/route");
    const response = await POST(post({ decision: "approved", requestId, ...manager }), ctx as never);
    expect(response.status).toBe(200);
    expect(advance).toHaveBeenCalledWith(7, expect.objectContaining({ status: "cancelled", cancelRequestId: requestId, staffName: "Mara Manager" }));
    expect(refundCancelledOrder).toHaveBeenCalledWith({}, { orderId: 7, approvedByName: "Mara Manager" });
    expect(await response.json()).toMatchObject({ status: "approved", refund: { id: "refund-1" }, refundError: null });
  });

  test("an unpaid Cash on Delivery Order is cancelled with no refund", async () => {
    advance.mockResolvedValue({ id: 7, status: "cancelled", paidAt: null });
    const { POST } = await import("@/app/api/internal/orders/[id]/cancel-request/route");
    const response = await POST(post({ decision: "approved", requestId, ...manager }), ctx as never);
    expect(response.status).toBe(200);
    expect(refundCancelledOrder).not.toHaveBeenCalled();
  });

  test("a refund that cannot start keeps the cancellation and says so", async () => {
    advance.mockResolvedValue({ id: 7, status: "cancelled", paidAt: new Date() });
    refundCancelledOrder.mockRejectedValue(new Error("Xendit down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { POST } = await import("@/app/api/internal/orders/[id]/cancel-request/route");
    const response = await POST(post({ decision: "approved", requestId, ...manager }), ctx as never);
    expect(response.status).toBe(200);
    expect((await response.json()).refundError).toMatch(/refund could not be started/);
  });

  test("declining leaves the Order and moves no money", async () => {
    declineCancel.mockResolvedValue({ replayed: false });
    const { POST } = await import("@/app/api/internal/orders/[id]/cancel-request/route");
    const response = await POST(post({ decision: "declined", requestId, reason: "Already handed to the courier", ...manager }), ctx as never);
    expect(response.status).toBe(200);
    expect(declineCancel).toHaveBeenCalledWith(7, requestId, "Already handed to the courier", manager);
    expect(advance).not.toHaveBeenCalled();
    expect(refundCancelledOrder).not.toHaveBeenCalled();
  });
});
