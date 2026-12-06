import { beforeEach, describe, expect, test, vi } from "vitest";

import { bookingIdOf, DELIVERY_EMAIL_KINDS, renderDeliveryEmail, sendDeliveryEmail } from "../lib/email/delivery-emails";
import { stableEmailId } from "../lib/email/outcomes";

const { sendMail } = vi.hoisted(() => ({ sendMail: vi.fn() }));
vi.mock("../lib/email/brevo-transport", () => ({
  createBrevoTransport: () => ({ transport: { sendMail }, sender: { address: "shop@brenraphaels.test" } }),
  requiredEnvironment: () => "https://shop.example.test",
}));

const booking = { orderId: 8, bookingId: "3643549994512535652", riderName: "TestDriver 34567", riderPlate: "VP9946964", riderPhone: "09181234567", shareLink: "https://share.sandbox.lalamove.com/x" };
const url = "https://shop.example.test/profile/orders?order=8";

beforeEach(() => { sendMail.mockReset(); sendMail.mockResolvedValue({ messageId: "<m1>" }); });

describe("Lalamove delivery emails", () => {
  test("a rider accepting, and the pickup, carry the rider's name, plate, phone and the tracking link", () => {
    for (const kind of ["rider-assigned", "picked-up"] as const) {
      const { text, html } = renderDeliveryEmail(kind, booking, url);
      expect(text).toContain("Rider: TestDriver 34567");
      expect(text).toContain("Plate number: VP9946964");
      expect(text).toContain("Phone: 09181234567");
      expect(text).toContain("Track Your Order: https://share.sandbox.lalamove.com/x");
      expect(html).toContain("Your rider");
    }
  });

  test("finding a new rider, and a failed delivery, name no rider", () => {
    const finding = renderDeliveryEmail("finding-rider", booking, url);
    expect(finding.subject).toBe("Order #8: we're finding a new rider");
    expect(finding.text).not.toContain("TestDriver");
    const failed = renderDeliveryEmail("delivery-failed", booking, url);
    expect(failed.subject).toBe("We couldn't deliver Order #8");
    expect(failed.text).toContain("refund your payment once a manager approves");
    expect(failed.text).toContain("order again");
    expect(failed.text).not.toContain("deliver it again");
    expect(failed.text).not.toContain("TestDriver");
  });

  test("no rider found says the delivery is delayed and the Order is still with the shop (epic-crms#914)", () => {
    const delayed = renderDeliveryEmail("delivery-delayed", booking, url);
    expect(delayed.subject).toBe("Order #8 is delayed: no rider was available");
    expect(delayed.text).toContain("couldn't find a rider");
    expect(delayed.text).toContain("booking a rider again");
    expect(delayed.text).not.toContain("TestDriver");
  });

  test("an occurrence names its booking, with or without the rider", () => {
    expect(bookingIdOf("3643549994512535652")).toBe("3643549994512535652");
    expect(bookingIdOf("3643549994512535652.80557")).toBe("3643549994512535652");
  });

  test.each(DELIVERY_EMAIL_KINDS)("%s goes out under its stable id", async (kind) => {
    await sendDeliveryEmail(kind, "a@b.com", booking, { id: stableEmailId(8, kind, booking.bookingId) });
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: "a@b.com", messageId: expect.stringContaining(`order-8-${kind}-${booking.bookingId}`) }));
  });
});
