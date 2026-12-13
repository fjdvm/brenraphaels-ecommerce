import { z } from "zod";

import { optionalNameField, optionalPhoneField, optionalTextField, urlField } from "./fields";

export const couriers = ["Lalamove", "Grab", "J&T Express"] as const;

export const trackingLink = urlField("Tracking link", 2048)
  .refine((value) => /^https:\/\//i.test(value), "The tracking link must start with https://")
  .refine((value) => { try { const url = new URL(value); return !url.username && !url.password; } catch { return false; } }, "The tracking link cannot hold a user name or password");

/** How far ahead an expected delivery may be set. */
export const EXPECTED_DELIVERY_MAX_DAYS = 30;

/** An expected delivery time: an ISO time with its offset, not more than an hour in the past and at most 30 days ahead. */
export const expectedDelivery = z.iso.datetime({ offset: true, error: "Enter when the Customer will receive the Order." })
  .refine((value) => {
    const at = new Date(value).getTime(), now = Date.now();
    return at >= now - 3_600_000 && at <= now + EXPECTED_DELIVERY_MAX_DAYS * 86_400_000;
  }, `The expected delivery must be from now up to ${EXPECTED_DELIVERY_MAX_DAYS} days ahead.`);

/** Courier booking Staff record at dispatch. The link is optional and, when given, `https` only; Staff can add it later. */
export const courierBooking = z.object({
  name: z.enum(couriers, { error: "Choose Lalamove, Grab or J&T Express" }),
  trackingUrl: trackingLink.optional(),
  riderName: optionalNameField({ max: 120, pattern: /^[\p{L}\p{M}\s'.-]+$/u, patternMessage: "Rider name can only contain letters, spaces, hyphens, apostrophes and periods" }).optional(),
  riderPlate: optionalTextField({ max: 16, pattern: /^[A-Za-z0-9 -]+$/, patternMessage: "Plate number can only contain letters, digits, spaces and hyphens" }).optional(),
  riderPhone: optionalPhoneField({ pattern: /^(\+?63|0)9\d{9}$/, patternMessage: "Enter a Philippine mobile number, like 0917 123 4567" }).optional(),
  /** When the Customer should receive the Order (owner's decision, 2026-12-13), an ISO time; shown on Delivery and My orders. */
  expectedDeliveryAt: expectedDelivery.optional(),
}).strict();

/** The courier's own page for a delivered manual booking, its proof of delivery (owner's decision, 2026-12-06). */
export const deliveryProofLink = urlField("Delivery link", 2048)
  .refine((value) => /^https:\/\//i.test(value), "The delivery link must start with https://")
  .refine((value) => { try { const url = new URL(value); return !url.username && !url.password; } catch { return false; } }, "The delivery link cannot hold a user name or password");

/** A rebooking after a failed delivery still needs the new booking's link. */
export const rebookCourierBooking = courierBooking.extend({ trackingUrl: trackingLink });

export type CourierBooking = z.infer<typeof courierBooking>;
