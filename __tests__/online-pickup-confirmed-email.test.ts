import { describe, expect, test, vi } from "vitest";

const sendMail = vi.hoisted(() => vi.fn());
vi.mock("@/lib/email/brevo-transport", () => ({
  createBrevoTransport: () => ({ transport: { sendMail }, sender: "s@x.com" }),
  requiredEnvironment: () => "https://shop.test",
}));

vi.mock("@/lib/pickup/instructions", async (original) => ({ ...(await original<object>()), loadPickupInstructions: async () => null }));

import { renderOnlinePickupConfirmedEmail, sendOrderOnlinePickupConfirmedEmail } from "@/lib/email/order-online-pickup-confirmed-email";

const base = {
  id: 9, fulfillmentMethod: "pickup", paymentMethod: "gcash", status: "confirmed",
  subtotalInCentavos: 50000, deliveryFeeInCentavos: null, totalInCentavos: 50000,
  lines: [{ productName: "Ube Halaya", sizeLabel: "250g", priceInCentavos: 25000, quantity: 2 }],
};
const order = base as never;
const url = "https://shop.test/profile/orders?order=9";

describe("Online payment + Pickup confirmation email", () => {
  test("shows items, total amount to pay and Pay for Your Order", () => {
    const { html, text, subject } = renderOnlinePickupConfirmedEmail(order, url);
    expect(subject).toBe("Order #9 confirmed");
    for (const body of [html, text]) {
      expect(body).toContain("Ube Halaya — 250g × 2");
      expect(body).not.toContain("discount");
      expect(body).toContain("Total amount to pay");
      expect(body).toContain("₱500");
      expect(body).toContain("Pay for Your Order");
      expect(body).toContain(url);
    }
    expect(html).toContain(`href="${url}"`);
    expect(html).toContain(">Pay for Your Order<");
    expect(html).toContain("#4A2373");
    expect(html).not.toContain("View Order");
  });

  test("falls back to the subtotal before a total is saved", () => {
    const noDiscount = { ...base, totalInCentavos: null } as never;
    const { html, text } = renderOnlinePickupConfirmedEmail(noDiscount, url);
    for (const body of [html, text]) {
      expect(body).not.toContain("Senior/PWD discount");
      expect(body).toContain("₱500");
    }
  });

  test("carries the pickup instructions and no ID reminder", () => {
    const instructions = { address: "1 Ube St, Makati", hours: "Mon-Sat 9-5", note: "Ring the bell" };
    const rendered = renderOnlinePickupConfirmedEmail(order, url, instructions);
    for (const body of [rendered.html, rendered.text]) {
      expect(body).toContain("1 Ube St, Makati");
      expect(body).toContain("Mon-Sat 9-5");
      expect(body).not.toContain("Senior Citizen or PWD ID");
    }
  });

  test("shows the saved payment deadline", () => {
    const placed = { ...base, createdAt: new Date("2026-11-18T06:14:00Z") } as never;
    const { html, text } = renderOnlinePickupConfirmedEmail(placed, url);
    for (const body of [html, text]) expect(body).toContain("Pay by Nov 19, 2026 · 2:14 PM");
  });

  test("sends HTML, text and the logo, linking the Customer's own Order", async () => {
    sendMail.mockReset();
    await sendOrderOnlinePickupConfirmedEmail("a@b.com", order);
    const sent = sendMail.mock.calls[0][0];
    expect(sent.to).toBe("a@b.com");
    expect(sent.html).toContain(url);
    expect(sent.html).toMatch(/src="https:\/\/[^"]+\/images\/email\/logo\.png"/);
    expect(sent.attachments ?? []).toEqual([]);
  });
});
