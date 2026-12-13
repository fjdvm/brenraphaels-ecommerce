// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const { requestRefund, refresh, prefill } = vi.hoisted(() => ({ requestRefund: vi.fn(), refresh: vi.fn(), prefill: vi.fn() }));
vi.mock("@/app/(site)/(protected)/profile/orders/actions", () => ({
  cancelOrder: vi.fn(), withdrawCancelRequest: vi.fn(), submitOrderFeedback: vi.fn(), markOrderReceived: vi.fn(), payOrderOnline: vi.fn(),
  requestRefundForFailedDelivery: requestRefund, refundAccountPrefill: prefill,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { OrdersBrowser } from "@/components/features/orders/orders-browser";
import type { CancellationStatus } from "@/lib/orders/cancellation-status";
import type { Order } from "@/lib/orders/orders";

afterEach(cleanup);
beforeEach(() => {
  requestRefund.mockReset(); refresh.mockReset(); prefill.mockReset();
  // The Customer's contact number, pre-filled as GCash (owner's decision, 2026-12-13).
  prefill.mockResolvedValue({ method: "gcash", accountName: "Maria Santos", accountNumber: "09171234567", bankName: null });
});

/** Opens Request refund, waits for the pre-filled account and ticks the confirmation. */
async function openAndConfirm() {
  fireEvent.click(screen.getByRole("button", { name: "Request refund" }));
  const dialog = screen.getByRole("dialog");
  await waitFor(() => expect((within(dialog).getByLabelText("Mobile number") as HTMLInputElement).value).toBe("09171234567"));
  fireEvent.click(within(dialog).getByRole("checkbox"));
  return dialog;
}

const order = (status: Order["status"], extra: Partial<Order> = {}): Order => ({
  id: 5084, fulfillmentMethod: "delivery", paymentMethod: "gcash", status, subtotalInCentavos: 20_000, deliveryFeeInCentavos: 14_400, totalInCentavos: 34_400,
  createdAt: new Date("2026-10-10T06:00:00Z"), lines: [], deliveryAddress: null, paymentProof: null, paidById: null, paidByName: "Xendit", paidAt: new Date(), deliveryPhotoRemovedAt: null, deliveryPhotoFileId: null, courier: null,
  ...extra,
} as unknown as Order);
const unreachable = { message: "We could not reach you.", reason: "Recipient unreachable" };
const renderFailed = (cancellation: CancellationStatus | null = null, failedDelivery = unreachable) =>
  render(<OrdersBrowser orders={[{ order: order("dispatched"), feedback: null, returnInProgress: false, failedDelivery, cancellation }]} />);

describe("a failed unreachable delivery on My orders", () => {
  test("lists only under Failed, never under Ongoing", () => {
    renderFailed();
    expect(screen.getByRole("button", { name: /^Failed/ }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /^Ongoing/ }));
    expect(screen.getByRole("status").textContent).toBe("No orders in this view.");
  });

  test("the tracker's last stop reads Failed with an exclamation mark, To receive done", () => {
    renderFailed();
    const steps = within(screen.getByRole("list", { name: "Order progress" })).getAllByRole("listitem");
    expect(steps.map((step) => step.textContent)).toEqual(["To pay", "To ship", "To receive", "!Failed"]);
    expect(steps[3].getAttribute("aria-current")).toBe("step");
    expect(screen.getByTestId("failed-step-icon").textContent).toBe("!");
  });

  test("shows Request refund and Raise a ticket instead of the rider card", () => {
    render(<OrdersBrowser orders={[{ order: order("dispatched", { courier: { name: "Lalamove", trackingUrl: "https://lalamove.example/track" } } as Partial<Order>), feedback: null, returnInProgress: false, failedDelivery: unreachable, cancellation: null }]} />);
    expect(screen.queryByText("Your rider is on the way")).toBeNull();
    expect(screen.queryByRole("link", { name: /Track Order/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Request refund" })).toBeTruthy();
  });

  test("offers Request refund and a Raise a ticket link to the Order", () => {
    renderFailed();
    expect(screen.getByRole("button", { name: "Request refund" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Raise a ticket" }).getAttribute("href")).toBe("/support/new?order=5084");
  });

  test("confirming shows the refund without the delivery fee, calls the action and shows Requesting… while it waits", async () => {
    let finish: (value: { ok: true }) => void = () => {};
    requestRefund.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    renderFailed();
    const dialog = await openAndConfirm();
    expect(dialog.textContent).toContain("We'll refund ₱200.00 (your delivery fee of ₱144.00 is kept because the rider couldn't reach you). A manager reviews it first, then our team sends it to the account below.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Yes, request refund" }));
    await waitFor(() => expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Requesting…" })).toBeTruthy());
    expect(requestRefund).toHaveBeenCalledWith(5084, { method: "gcash", accountName: "Maria Santos", accountNumber: "09171234567", confirmed: true });
    finish({ ok: true });
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  test("a refusal is shown in words", async () => {
    requestRefund.mockResolvedValue({ ok: false, message: "A manager already decided." });
    renderFailed();
    await openAndConfirm();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Yes, request refund" }));
    expect((await screen.findByRole("alert")).textContent).toContain("A manager already decided.");
    expect(refresh).not.toHaveBeenCalled();
  });

  test("waiting for a manager says so and offers no Request refund", () => {
    renderFailed({ status: "waiting-manager", reason: null, declineReason: null });
    expect(screen.getByText("Refund requested · a manager is reviewing it")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Request refund" })).toBeNull();
  });

  test("an approved request not yet settled says our team is sending the refund and never offers Request refund again", () => {
    renderFailed({ status: "approved", reason: null, declineReason: null });
    expect(screen.getByText("Refund approved · our team is sending it")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Request refund" })).toBeNull();
    expect(screen.getByRole("link", { name: "Raise a ticket" })).toBeTruthy();
  });

  test("a settled request says Refunded, with no Request refund", () => {
    renderFailed({ status: "cancelled", reason: null, declineReason: null });
    expect(screen.getAllByRole("status").map((s) => s.textContent)).toContain("Refunded");
    expect(screen.queryByRole("button", { name: "Request refund" })).toBeNull();
    expect(screen.queryByText("Refund requested · a manager is reviewing it")).toBeNull();
  });

  test("declined shows the reason and only Raise a ticket", () => {
    renderFailed({ status: "declined", reason: null, declineReason: "Rider reached the address." });
    expect(screen.getAllByText(/Rider reached the address\./).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Request refund" })).toBeNull();
    expect(screen.getByRole("link", { name: "Raise a ticket" })).toBeTruthy();
  });

  test("a failed Order that is not unreachable shows neither button", () => {
    renderFailed(null, { message: "Wrong address.", reason: "Wrong address" });
    expect(screen.queryByRole("button", { name: "Request refund" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Raise a ticket" })).toBeNull();
  });
});

describe("the Delivered chip", () => {
  test("lists a delivered Order whose window is open", () => {
    const delivered = order("delivered", { deliveredAt: new Date() });
    render(<OrdersBrowser orders={[{ order: delivered, feedback: null, returnInProgress: false }]} />);
    fireEvent.click(screen.getByRole("button", { name: /^Delivered/ }));
    expect(screen.getByRole("heading", { name: "Order #5084" })).toBeTruthy();
  });
});
