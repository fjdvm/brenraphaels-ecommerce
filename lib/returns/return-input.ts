import { z } from "zod";
import { multilineTextField, textField } from "../validators/fields";

import { refundDestinationInput } from "./refund-destination";
import { evidenceLimits, evidenceRoles, evidenceTypes } from "./evidence-rules";

export { evidenceLimits, evidenceRoles, evidenceTypes };
export type { EvidenceRole } from "./evidence-rules";

/** A lot (batch) code as printed on the label, e.g. UBE-261205-02. */
export const lotCodeField = textField("Lot code", { min: 1, max: 60, pattern: /^[A-Za-z0-9 ./#-]+$/, patternMessage: "Enter the lot code as printed on the label", rejectInvisible: true });

const uploadToken = textField("Evidence upload", { min: 1, max: 4096,
  pattern: /^[A-Za-z0-9_.-]+$/, patternMessage: "Choose evidence uploaded for this Order", rejectInvisible: true });

export const returnRequestInput = z.object({
  orderLineIds: z.array(z.number().int().positive().max(2147483647)).min(1, "Choose at least one whole Order item").max(100)
    .refine((ids) => new Set(ids).size === ids.length, "Choose each Order item only once"),
  reason: z.enum(["damaged", "defective", "spoiled", "wrong item", "other"]),
  /** The batch code and expiry date printed on the label, which the shop's QA checks against the photos and video.
   * Older clients send one batch code for every item; current ones send `lotCodes`, one per item (owner's decision, 2026-12-06). */
  batchCode: lotCodeField.optional(),
  lotCodes: z.array(z.object({ orderLineId: z.number().int().positive().max(2147483647), lotCode: lotCodeField }).strict()).max(100).optional(),
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the expiry date printed on the label")
    .refine((value) => { const d = new Date(`${value}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value; }, "Enter the expiry date printed on the label"),
  note: multilineTextField("Note", { optional: true, max: 2000,
    pattern: /^[^<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/u,
    patternMessage: "Note cannot contain angle brackets or control characters" }),
  /** Returns are refund-only (owner's decision, 2026-12-06): a replacement is refused; omitted means refund. */
  preferredResolution: z.literal("refund", { error: "Returns are refunded only. Want a new one? Place a new Order." }).default("refund"),
  /** Required for a refund the shop can send; the Customer's own confirmed details, never a payment proof's recipient. */
  refundDestination: refundDestinationInput.optional(),
  photoUploadTokens: z.array(uploadToken).min(1, "Attach one to three photos").max(3, "Attach one to three photos")
    .refine((tokens) => new Set(tokens).size === tokens.length, "Choose each photo only once"),
  /** Required by the shop's policy: the video shows the product, its batch code and expiry date. */
  videoUploadToken: uploadToken,
}).strict().superRefine((value, ctx) => {
  const lines = new Set(value.orderLineIds);
  const coded = new Set<number>();
  for (const entry of value.lotCodes ?? []) {
    if (!lines.has(entry.orderLineId) || coded.has(entry.orderLineId)) {
      ctx.addIssue({ code: "custom", message: "Enter one lot code for each chosen item", path: ["lotCodes"] });
      return;
    }
    coded.add(entry.orderLineId);
  }
  if (!value.batchCode && value.orderLineIds.some((id) => !coded.has(id))) {
    ctx.addIssue({ code: "custom", message: "Enter the lot code of each item, as printed on its label", path: ["lotCodes"] });
  }
});

/** The lot code of each returned item, from `lotCodes` or, for older clients, the one batch code. */
export function lotCodesFor(parsed: { orderLineIds: number[]; batchCode?: string; lotCodes?: { orderLineId: number; lotCode: string }[] }) {
  const codes = new Map(parsed.lotCodes?.map((entry) => [entry.orderLineId, entry.lotCode]));
  return new Map(parsed.orderLineIds.map((id) => [id, codes.get(id) ?? parsed.batchCode ?? ""]));
}

export const evidenceUploadInput = z.object({
  role: z.enum(evidenceRoles),
  contentType: z.enum(["image/jpeg", "image/png", "video/mp4", "video/quicktime"]),
  size: z.number().int().positive(),
}).strict().superRefine((value, ctx) => {
  if (!evidenceTypes[value.role].includes(value.contentType)) {
    ctx.addIssue({ code: "custom", message: "Photos must be JPG or PNG; videos must be MP4 or MOV", path: ["contentType"] });
  }
  if (value.size > evidenceLimits[value.role]) {
    ctx.addIssue({ code: "custom", message: value.role === "photo" ? "Photos must be 5 MB or smaller" : "Videos must be 25 MB or smaller", path: ["size"] });
  }
});

export class ReturnRequestError extends Error {
  constructor(message: string, public readonly status: 400 | 404 | 409 | 503 = 409) { super(message); }
}
