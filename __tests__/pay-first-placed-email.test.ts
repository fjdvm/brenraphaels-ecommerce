import { beforeEach, describe, expect, test, vi } from "vitest";

const sendMail = vi.hoisted(() => vi.fn());
vi.mock("@/lib/email/brevo-transport", () => ({
  createBrevoTransport: () => ({ transport: { sendMail }, sender: "s@x.com" }),
  requiredEnvironment: () => "https://shop.test",
}));
vi.mock("@/lib/db", () => ({ getDatabase: () => ({ execute: async () => [] }) }));

import { sendOrderPlacedEmail, sendPayOnlineEmail } from "@/lib/email/order-placed-email";

const payFirst = {
  id: 12, fulfillmentMethod: "delivery", paymentMethod: "gcash", status: "confirmed", freeDelivery: false,
  subtotalInCentavos: 21900, deliveryFeeInCentavos: 14600, approvedDiscountInCentavos: 0, totalInCentavos: 36500,
  createdAt: new Date("2026-12-04T14:41:00Z"), confirmedAt: new Date("2026-12-04T14:41:00Z"), paymentWindowHours: 24,
  lines: [{ productName: "Ube Powder", sizeLabel: "100 g", quantity: 1, priceInCentavos: 21900 }],
} as never;

beforeEach(() => sendMail.mockReset());

describe("the email at placement for a pay-first Order", () => {
  test("sends nothing: the Customer goes straight to Xendit and gets the paid receipt instead", async () => {
    await sendOrderPlacedEmail("a@b.com", payFirst);
    expect(sendMail).not.toHaveBeenCalled();
  });

  test("Cash on Delivery still gets 'Your order is placed'", async () => {
    await sendOrderPlacedEmail("a@b.com", { ...(payFirst as object), paymentMethod: "cash-on-delivery", status: "placed" } as never);
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ subject: "Order #12 placed" }));
  });

  test("the Pay now email, sent only when Xendit's page could not open, asks to complete the payment", async () => {
    await sendPayOnlineEmail("a@b.com", payFirst);
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ subject: "Order #12: complete your payment", text: expect.stringContaining("Pay now: https://shop.test/checkout/placed/12") }));
  });
});
