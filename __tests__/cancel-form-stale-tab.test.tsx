// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), cancelOrder: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/app/(site)/(protected)/profile/orders/actions", () => ({
  cancelOrder: mocks.cancelOrder,
}));

import { CancelOrderForm } from "@/components/features/orders/cancel-order-form";
import type { CancelRequestView } from "@/lib/orders/cancel-requests";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const waiting: CancelRequestView = { requestId: "r1", status: "waiting", reason: "I ordered by mistake", declineReason: null, decidedByName: null, requestedAt: "2026-12-10T00:00:00Z" };
const keyOf = (request: CancelRequestView | null) => `${request?.requestId ?? "none"}:${request?.status ?? "none"}`;

test("a request sent before the change still shows that it waits, with Contact us and no Withdraw request (2026-12-13)", () => {
  render(<CancelOrderForm key={keyOf(waiting)} mode="contact" orderId={8} request={waiting} />);
  expect(screen.getByText(/waiting for a manager to review it/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Contact us" }).getAttribute("href")).toBe("/support/new?order=8");
  expect(screen.queryByRole("button", { name: /withdraw request|request cancellation/i })).toBeNull();
});

test("a stale tab's Cancel order is refused, says why and refreshes the page", async () => {
  const paid = "Your payment arrived, so this order can no longer be cancelled here. Contact us and we'll help.";
  mocks.cancelOrder.mockResolvedValue({ stale: true, message: paid });
  render(<CancelOrderForm key={keyOf(null)} mode="instant" orderId={7} request={null} />);
  fireEvent.click(screen.getByRole("button", { name: "Cancel order" }));
  await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: "Cancel order" }).at(-1)!); });
  expect(mocks.refresh).toHaveBeenCalled();
  expect(screen.getByText(paid)).toBeTruthy();
});
