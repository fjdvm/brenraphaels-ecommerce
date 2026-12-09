import { afterEach, expect, test, vi } from "vitest";

const deps = vi.hoisted(() => ({ start: vi.fn(), reconcile: vi.fn(async () => [] as number[]) }));
vi.mock("@/lib/orders/settle-invoice", () => ({ reconcilePendingPayments: deps.reconcile }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDatabase: vi.fn(() => ({})) }));
vi.mock("@/lib/customer/current-visitor", () => ({ requireCustomer: async () => ({ userId: "c1", email: "maria@example.com" }) }));
vi.mock("@/lib/payments/xendit", async (original) => ({
  ...(await original<typeof import("@/lib/payments/xendit")>()),
  xenditConfig: () => ({ secretKey: "xnd_development_k", webhookToken: "t", baseUrl: "https://api.xendit.co" }),
}));
vi.mock("@/lib/orders/online-payment", async (original) => ({
  ...(await original<typeof import("@/lib/orders/online-payment")>()), startOnlinePayment: deps.start,
}));

import { payOrderOnline } from "@/app/(site)/(protected)/profile/orders/actions";

afterEach(() => vi.clearAllMocks());

// Regression: the Order number arrives as a number, and the shared field validator reads text.
test("Pay now passes the Customer's numeric Order id through and returns Xendit's page", async () => {
  deps.start.mockResolvedValue({ invoiceUrl: "https://checkout-staging.xendit.co/web/inv_1" });
  expect(await payOrderOnline(5073)).toEqual({ ok: true, invoiceUrl: "https://checkout-staging.xendit.co/web/inv_1" });
  expect(deps.start).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ customerId: "c1", orderId: 5073 }));
});

test("Pay now first asks Xendit about a waiting payment, and opens no second page when it already went through", async () => {
  deps.reconcile.mockResolvedValueOnce([5073]);
  expect(await payOrderOnline(5073)).toEqual({ ok: false, stale: true, message: "Your payment already went through. Your Order is now To ship." });
  expect(deps.reconcile).toHaveBeenCalledWith(expect.anything(), expect.anything(), { orderIds: [5073], customerId: "c1" });
  expect(deps.start).not.toHaveBeenCalled();
});

test("Pay now refuses a malformed Order id without asking Xendit", async () => {
  expect(await payOrderOnline(-1)).toEqual({ ok: false, message: "Order was not found." });
  expect(deps.start).not.toHaveBeenCalled();
});
