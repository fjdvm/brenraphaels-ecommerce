import { beforeEach, describe, expect, test, vi } from "vitest";

import { bookingIdOf, DELIVERY_EMAIL_KINDS, renderDeliveryEmail, sendDeliveryEmail } from "../lib/email/delivery-emails";
import { stableEmailId } from "../lib/email/outcomes";

const { sendMail } = vi.hoisted(() => ({ sendMail: vi.fn() }));
vi.mock("../lib/email/brevo-transport", () => ({
  createBrevoTransport: () => ({ transport: { sendMail }, sender: { address: "shop@brenraphaels.test" } }),
  requiredEnvironment: () => "https://shop.example.test",
}));

const booking = { orderId: 8, bookingId: "3643549994512535652", riderName: "TestDriver 34567", riderPlate: "VP9946964", vehicle: "MOTORCYCLE", shareLink: "https://share.sandbox.lalamove.com/x", lateReason: null };
const url = "https://shop.example.test/profile/orders?order=8";

beforeEach(() => { sendMail.mockReset(); sendMail.mockResolvedValue({ messageId: "<m1>" }); });

describe("Lalamove delivery emails", () => {
  test("a rider accepting, and the pickup, carry the rider's name, vehicle, plate and the tracking link, never a phone (epic-crms#920)", () => {
    for (const kind of ["rider-assigned", "picked-up"] as const) {
      const { text, html } = renderDeliveryEmail(kind, booking, url);
      expect(text).toContain("Rider: TestDriver 34567");
      expect(text).toContain("Vehicle: Motorcycle");
      expect(text).toContain("Plate number: VP9946964");
      expect(text).toContain("Track Your Order: https://share.sandbox.lalamove.com/x");
      expect(text).not.toMatch(/Phone:|0918/);
      expect(html).not.toMatch(/Phone:|0918/);
      expect(html).toContain("Your rider");
    }
    expect(renderDeliveryEmail("rider-assigned", booking, url).text).toContain("use Lalamove's tracking page");
  });

  test("there is no email for searching for a rider", () => {
    expect(DELIVERY_EMAIL_KINDS).not.toContain("finding-rider");
  });

  test("a failed delivery names no rider, gives the reason and the next step", () => {
    const failed = renderDeliveryEmail("delivery-failed", booking, url);
    expect(failed.subject).toBe("We couldn't deliver Order #8");
    expect(failed.text).toContain("nothing has been refunded yet");
    expect(failed.text).toContain("request a refund or raise a ticket");
    // Said once, in the message; the note only gives the phone number.
    expect(failed.text.match(/request a refund or raise a ticket/gi)).toHaveLength(1);
    expect(failed.text).not.toContain("deliver it again");
    expect(failed.text).not.toContain("TestDriver");
    expect(failed.text).toContain("couldn't reach you");
    expect(failed.text).toContain("call us at 0962 243 0388");
  });

  test("Delayed says why: no pickup yet, or past the estimated arrival with the tracking link (epic-crms#920)", () => {
    const noPickup = renderDeliveryEmail("delivery-delayed", { ...booking, lateReason: "no-pickup" }, url);
    expect(noPickup.subject).toBe("Order #8 is running late");
    expect(noPickup.text).toContain("hasn't been picked up");
    expect(noPickup.text).not.toContain("TestDriver");
    const pastEta = renderDeliveryEmail("delivery-delayed", { ...booking, lateReason: "past-eta" }, url);
    expect(pastEta.text).toContain("taking longer than expected");
    expect(pastEta.text).toContain("Track Your Order: https://share.sandbox.lalamove.com/x");
    expect(pastEta.text).not.toMatch(/Phone:|0918/);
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
