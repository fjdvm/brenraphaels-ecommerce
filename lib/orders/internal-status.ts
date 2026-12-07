import { z } from "zod";

import { courierBooking, deliveryProofLink } from "../validators/courier";
import { fileIdField } from "../validators/file-id";
import { staffAttribution, staffReasonField } from "../validators/staff";
import { orderStatuses } from "./orders";

const statusUpdate = z.discriminatedUnion("status", [
  z.object({ status: z.literal("preparing"), ...staffAttribution.shape }).strict(),
  z.object({
    status: z.literal("paid"),
    deliveryFeeInCentavos: z.number().int().nonnegative().optional(),
    approvedAnyway: z.object({ reason: staffReasonField("Reason") }).strict().optional(),
    ...staffAttribution.shape,
  }).strict(),
  z.object({
    status: z.literal("confirmed"),
    subtotalInCentavos: z.number().int().nonnegative(),
    /** Ignored: the online Senior/PWD discount is gone, but CREOMS builds from before its removal still send it. */
    approvedDiscountInCentavos: z.number().int().nonnegative().optional(),
    /** Null for Pickup; ₱0 is a valid entered fee for Delivery. */
    deliveryFeeInCentavos: z.number().int().nonnegative().nullable(),
    totalInCentavos: z.number().int().nonnegative(),
    /** The Payment account Staff chose for an online-payment Order; the Pay your Order email shows only this one. */
    paymentAccountId: z.string().uuid().optional(),
    staffId: z.unknown().optional(),
    staffName: z.unknown().optional(),
  }).strict(),
  z.object({
    status: z.literal("delivered"),
    /** The courier's page for this delivery (owner's decision, 2026-12-06). Older CREOMS builds send a photo instead. */
    deliveryProofUrl: deliveryProofLink.optional(),
    deliveryPhotoFileId: fileIdField.optional(),
    deliveryFeeInCentavos: z.number().int().nonnegative().optional(),
    /** The cash Staff collected on a Cash on Delivery Order, saved with the move (epic-crms#601). */
    codCollection: z.object({ amountInCentavos: z.number().int().nonnegative(), ...staffAttribution.shape }).strict().optional(),
    staffId: z.unknown().optional(),
    staffName: z.unknown().optional(),
  }).strict(),
  z.object({ status: z.literal("collected"), ...staffAttribution.shape }).strict(),
  z.object({
    status: z.literal("dispatched"),
    courier: courierBooking.optional(),
    deliveryFeeInCentavos: z.number().int().nonnegative().optional(),
    staffId: z.unknown().optional(),
    staffName: z.unknown().optional(),
  }).strict(),
  z.object({
    status: z.enum(orderStatuses).exclude(["paid", "received", "delivered", "dispatched", "preparing", "confirmed", "collected"]),
    deliveryFeeInCentavos: z.number().int().nonnegative().optional(),
    /** Why Staff rejected (cancelled) the Order; saved and shown to the Customer. */
    reason: staffReasonField("Reason").optional(),
    // Attribution is only used for paid; other moves ignore it.
    staffId: z.unknown().optional(),
    staffName: z.unknown().optional(),
  }).strict(),
]);

export type InternalOrderStatusUpdate = ReturnType<typeof parseInternalOrderStatusUpdate>;

/** Validates the body of an already-authenticated Order status request. */
export function parseInternalOrderStatusUpdate(payload: unknown) {
  const update = statusUpdate.parse(payload);
  if (update.status === "paid" || update.status === "preparing") return update;
  if (update.status === "collected") return { status: update.status };
  if (update.status === "confirmed") return {
    status: update.status,
    subtotalInCentavos: update.subtotalInCentavos,
    deliveryFeeInCentavos: update.deliveryFeeInCentavos,
    totalInCentavos: update.totalInCentavos,
    ...(update.paymentAccountId === undefined ? {} : { paymentAccountId: update.paymentAccountId }),
  };
  if (update.status === "delivered" && (update.deliveryProofUrl === undefined) === (update.deliveryPhotoFileId === undefined)) {
    throw new z.ZodError([{ code: "custom", path: ["deliveryProofUrl"], message: "Give the courier's delivery link to mark this Order delivered.", input: payload }]);
  }
  if (update.status === "delivered") return {
    status: update.status,
    ...(update.deliveryProofUrl === undefined ? {} : { deliveryProofUrl: update.deliveryProofUrl }),
    ...(update.deliveryPhotoFileId === undefined ? {} : { deliveryPhotoFileId: update.deliveryPhotoFileId }),
    ...(update.deliveryFeeInCentavos === undefined ? {} : { deliveryFeeInCentavos: update.deliveryFeeInCentavos }),
    ...(update.codCollection === undefined ? {} : { codCollection: update.codCollection }),
  };
  return {
    status: update.status,
    ...(update.status === "cancelled" && (update.staffId !== undefined || update.staffName !== undefined) ? staffAttribution.parse(update) : {}),
    ...(update.status === "cancelled" && "reason" in update && update.reason ? { cancelReason: update.reason } : {}),
    ...("courier" in update && update.courier ? { courier: update.courier } : {}),
    ...(update.deliveryFeeInCentavos === undefined ? {} : { deliveryFeeInCentavos: update.deliveryFeeInCentavos }),
  };
}
