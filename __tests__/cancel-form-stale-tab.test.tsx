// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), cancelOrder: vi.fn(), withdraw: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/app/(site)/(protected)/profile/orders/actions", () => ({
  cancelOrder: mocks.cancelOrder, withdrawCancelRequest: mocks.withdraw,
}));

import { CancelOrderForm } from "@/components/features/orders/cancel-order-form";
import type { CancelRequestView } from "@/lib/orders/cancel-requests";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const waiting: CancelRequestView = { requestId: "r1", status: "waiting", reason: "I ordered by mistake", declineReason: null, decidedByName: null, requestedAt: "2026-12-10T00:00:00Z" };
const keyOf = (request: CancelRequestView | null) => `${request?.requestId ?? "none"}:${request?.status ?? "none"}`;

test("a stale tab sending a request again is told it was already asked, even after the refresh redraws the card", async () => {
  const already = "You already asked to cancel this order, maybe in another tab. It is still waiting for a manager, so we did not send it again.";
  // The server sends the refreshed page with its answer: the card is redrawn for the other tab's request in the same render.
  const page = { redraw: () => {} };
  mocks.cancelOrder.mockImplementation(async () => {
    await Promise.resolve();
    page.redraw();
    return { requested: true, stale: true, message: already };
  });
  const { rerender } = render(<CancelOrderForm key={keyOf(null)} mode="request" orderId={7} request={null} />);
  page.redraw = () => rerender(<CancelOrderForm key={keyOf(waiting)} mode="request" orderId={7} request={waiting} />);
  fireEvent.click(screen.getByRole("button", { name: "Request cancellation" }));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send request" })); });
  expect(screen.getByRole("button", { name: "Withdraw request" })).toBeTruthy();
  expect(screen.getByText(already)).toBeTruthy();
});

test("a stale tab withdrawing a request already withdrawn is told so after the refresh", async () => {
  const gone = "This request was already withdrawn or decided, maybe in another tab. Here is your order's latest status.";
  mocks.withdraw.mockResolvedValue({ ok: false, stale: true, message: gone });
  const { rerender } = render(<CancelOrderForm key={keyOf(waiting)} mode="request" orderId={8} request={waiting} />);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Withdraw request" })); });
  expect(mocks.refresh).toHaveBeenCalled();
  const withdrawn = { ...waiting, status: "withdrawn" as const };
  rerender(<CancelOrderForm key={keyOf(withdrawn)} mode="request" orderId={8} request={withdrawn} />);
  expect(screen.getByRole("button", { name: "Request cancellation" })).toBeTruthy();
  expect(screen.getByText(gone)).toBeTruthy();
});
