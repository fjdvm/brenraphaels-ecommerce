// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";

import { CancellationRefundLine, RequestCancellation } from "@/components/features/orders/request-cancellation";
import { CANCEL_REASONS, parseCancelReason } from "@/lib/orders/cancel-reasons";

afterEach(cleanup);

test("with no existing request there is no button and no rider text", () => {
  const { container } = render(<RequestCancellation request={null} />);
  expect(container.textContent).toBe("");
  expect(screen.queryByRole("button", { name: "Request cancellation" })).toBeNull();
});

test.each([
  [{ status: "waiting-manager", reason: null, declineReason: null }, "Cancellation in review"],
  [{ status: "approved", reason: null, declineReason: null }, "Cancellation approved"],
  [{ status: "declined", reason: null, declineReason: "Parcel is at your door" }, "Parcel is at your door"],
  [{ status: "cancelled", reason: null, declineReason: null }, "Order cancelled"],
] as const)("shows a clear status for %o", (request, text) => {
  render(<RequestCancellation request={request} />);
  expect(screen.getByRole("status").textContent).toContain(text);
  expect(screen.queryByRole("button", { name: "Request cancellation" })).toBeNull();
});

test("a cancelled Order shows why it was cancelled", () => {
  render(<RequestCancellation request={{ status: "cancelled", reason: "Customer unreachable", declineReason: null }} />);
  expect(screen.getByRole("status").textContent).toContain("Order cancelled.");
  expect(screen.getByRole("status").textContent).toContain("Reason: Customer unreachable");
});

test("a cancelled Order without a saved reason shows no empty Reason line", () => {
  render(<RequestCancellation request={{ status: "cancelled", reason: null, declineReason: null }} />);
  expect(screen.getByRole("status").textContent).toBe("Order cancelled.");
});

// Owner's request, 2026-12-13: the shop's reason comes from a list, shared with CREOMS, and the Customer sees it and the refund.
test("keeps the same reason list as CREOMS", () => {
  expect(CANCEL_REASONS.map((r) => [r.code, r.label])).toEqual([
    ["customer-asked", "Customer asked to cancel"],
    ["address", "Wrong or incomplete address"],
    ["courier", "Courier problem"],
    ["stock", "Item damaged or out of stock"],
    ["payment", "Payment problem"],
    ["other", "Other"],
  ]);
  expect(parseCancelReason("Courier problem: Rider cancelled twice")).toEqual({ code: "courier", label: "Courier problem", note: "Rider cancelled twice" });
  expect(parseCancelReason("Changed my mind")).toBeNull();
});

test("a cancellation in review shows the reason as its label and note", () => {
  render(<RequestCancellation request={{ status: "waiting-manager", reason: "Courier problem: Rider cancelled twice", declineReason: null }} />);
  const status = screen.getByRole("status").textContent;
  expect(status).toContain("Cancellation in review");
  expect(status).toContain("Reason: Courier problem");
  expect(status).toContain("Rider cancelled twice");
});

test.each([
  [{ state: "pending", amountInCentavos: 35500 }, "Refund pending: our team will send ₱355.00"],
  [{ state: "refunded", amountInCentavos: 35500 }, "Refunded ₱355.00"],
  [{ state: "delayed", amountInCentavos: 35500 }, "Refund of ₱355.00 delayed"],
] as const)("a cancelled paid Order shows its refund %o", (refund, text) => {
  render(<CancellationRefundLine refund={refund} />);
  expect(screen.getByRole("status", { name: "Refund" }).textContent).toContain(text);
});

test("no refund line without a refund", () => {
  const { container } = render(<CancellationRefundLine refund={null} />);
  expect(container.textContent).toBe("");
});

test("a refund marked Refunded by hand shows its reference number and the transfer screenshot (2026-12-13)", () => {
  render(<CancellationRefundLine refund={{ state: "refunded", amountInCentavos: 35500, refundId: "ref_abc", reference: "GC-12345", hasProof: true }} />);
  expect(screen.getByText("GC-12345")).toBeTruthy();
  expect(screen.getByRole("link", { name: "View transfer screenshot" }).getAttribute("href")).toBe("/api/refunds/ref_abc/proof");
});

test("a pending refund shows no reference or screenshot", () => {
  render(<CancellationRefundLine refund={{ state: "pending", amountInCentavos: 35500, refundId: "ref_abc" }} />);
  expect(screen.queryByRole("link", { name: "View transfer screenshot" })).toBeNull();
  expect(screen.getByRole("status", { name: "Refund" }).textContent).toBe("Refund pending: our team will send ₱355.00 back to you.");
});
