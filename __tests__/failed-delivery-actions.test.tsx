// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

const { requestFailedDeliveryRefund } = vi.hoisted(() => ({ requestFailedDeliveryRefund: vi.fn() }));
vi.mock("@/app/(site)/(protected)/profile/orders/actions", () => ({ requestFailedDeliveryRefund }));

import { FailedDeliveryActions } from "@/components/features/orders/failed-delivery-actions";

afterEach(() => { cleanup(); requestFailedDeliveryRefund.mockReset(); });

test("Ask to redeliver opens the Order's Ticket, or a new one for the Order", () => {
  const { rerender } = render(<FailedDeliveryActions orderId={7} options={{ canRequestRefund: false, ticketId: 431, redeliveryFee: null }} />);
  expect(screen.getByRole("link", { name: "Ask to redeliver" }).getAttribute("href")).toBe("/support/431");
  expect(screen.queryByRole("button", { name: "Request refund" })).toBeNull();
  rerender(<FailedDeliveryActions orderId={7} options={{ canRequestRefund: true, ticketId: null, redeliveryFee: null }} />);
  expect(screen.getByRole("link", { name: "Ask to redeliver" }).getAttribute("href")).toBe("/support/new?order=7");
});

test("Request refund confirms first, waits for the server, and says it was sent", async () => {
  requestFailedDeliveryRefund.mockResolvedValue({ ok: true });
  render(<FailedDeliveryActions orderId={7} options={{ canRequestRefund: true, ticketId: null, redeliveryFee: null }} />);
  fireEvent.click(screen.getByRole("button", { name: "Request refund" }));
  expect(screen.getByText(/less the delivery fee/)).toBeTruthy();
  expect(requestFailedDeliveryRefund).not.toHaveBeenCalled();
  fireEvent.click(screen.getAllByRole("button", { name: "Request refund" }).at(-1)!);
  await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Refund requested"));
  expect(requestFailedDeliveryRefund).toHaveBeenCalledWith(7);
});

test("a refusal is said plainly and nothing shows as sent", async () => {
  requestFailedDeliveryRefund.mockResolvedValue({ ok: false, message: "This Order can't be refunded here. Message us and we'll help." });
  render(<FailedDeliveryActions orderId={7} options={{ canRequestRefund: true, ticketId: null, redeliveryFee: null }} />);
  fireEvent.click(screen.getByRole("button", { name: "Request refund" }));
  fireEvent.click(screen.getAllByRole("button", { name: "Request refund" }).at(-1)!);
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("can't be refunded here"));
  expect(screen.queryByText("Refund requested")).toBeNull();
});

test("a redelivery fee to pay opens Xendit; once paid it says a rider is being booked, with no refund or redeliver buttons", () => {
  const { rerender } = render(<FailedDeliveryActions orderId={7} options={{ canRequestRefund: false, ticketId: 431, redeliveryFee: { amountInCentavos: 14400, invoiceUrl: "https://checkout-staging.xendit.co/web/inv_9", status: "waiting" } }} />);
  const pay = screen.getByRole("link", { name: /Pay ₱144/ });
  expect(pay.getAttribute("href")).toBe("https://checkout-staging.xendit.co/web/inv_9");
  rerender(<FailedDeliveryActions orderId={7} options={{ canRequestRefund: false, ticketId: 431, redeliveryFee: { amountInCentavos: 14400, invoiceUrl: "https://checkout-staging.xendit.co/web/inv_9", status: "paid" } }} />);
  expect(screen.getByRole("status").textContent).toContain("booking a new rider");
  expect(screen.queryByRole("link", { name: /Pay/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Request refund" })).toBeNull();
});
