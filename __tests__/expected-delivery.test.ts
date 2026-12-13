import { describe, expect, test } from "vitest";

import { courierBooking } from "@/lib/validators/courier";

const booking = { name: "Grab" as const, trackingUrl: "https://share.grab.com/x" };
const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

describe("expected delivery at dispatch", () => {
  test("accepts a time from now up to 30 days ahead, with its offset", () => {
    expect(courierBooking.safeParse({ ...booking, expectedDeliveryAt: inHours(3) }).success).toBe(true);
    expect(courierBooking.safeParse({ ...booking, expectedDeliveryAt: "2030-01-01T15:00:00+08:00" }).success).toBe(false);
  });

  test("refuses a time long past, too far ahead, or not a time at all", () => {
    expect(courierBooking.safeParse({ ...booking, expectedDeliveryAt: inHours(-5) }).success).toBe(false);
    expect(courierBooking.safeParse({ ...booking, expectedDeliveryAt: inHours(24 * 31) }).success).toBe(false);
    expect(courierBooking.safeParse({ ...booking, expectedDeliveryAt: "tomorrow" }).success).toBe(false);
  });

  test("stays optional, so older CREOMS builds and booking edits still pass", () => {
    expect(courierBooking.safeParse(booking).success).toBe(true);
  });
});
