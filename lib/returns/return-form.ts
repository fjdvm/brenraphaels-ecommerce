import { evidenceFileError, maxPhotos } from "./evidence-rules";

export const returnReasons = [
  { value: "damaged", label: "Damaged" },
  { value: "defective", label: "Defective" },
  { value: "spoiled", label: "Spoiled" },
  { value: "wrong item", label: "Wrong item" },
  { value: "other", label: "Other" },
] as const;
export type ReturnReason = (typeof returnReasons)[number]["value"];
/** Returns are refund-only (owner's decision, 2026-12-06): a Customer who wants a new item places a new Order. */
export type PreferredResolution = "refund";

export type ReturnFormValues = {
  orderLineIds: number[];
  reason: ReturnReason | "";
  note: string;
  photos: { type: string; size: number }[];
  video: { type: string; size: number } | null;
  /** The lot code printed on each chosen item's label, by Order line (owner's decision, 2026-12-06). */
  lotCodes: Record<number, string>;
  expiryDate: string;
};

export type ReturnFormErrors = Partial<Record<"orderLineIds" | "reason" | "note" | "photos" | "video" | "lotCodes" | "expiryDate", string>>;

const lotCodePattern = /^[A-Za-z0-9 ./#-]{1,60}$/;
/** A lot code as it is typed: only letters, digits, spaces and . / # - ever reach the box. */
export const lotCodeCharacters = (value: string) => value.replace(/[^A-Za-z0-9 ./#-]/g, "");

/** The chosen items whose lot code is missing or not as printed, so the form can mark each one. */
export function lotCodeProblems(values: Pick<ReturnFormValues, "orderLineIds" | "lotCodes">): number[] {
  return values.orderLineIds.filter((id) => !lotCodePattern.test((values.lotCodes[id] ?? "").trim()));
}

const noteLimit = 2000;
const notePattern = /^[^<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/u;

/** Mirrors the server's rules so mistakes show before anything uploads. The server remains the authority. */
/** Today in Philippine time ("YYYY-MM-DD"): the earliest expiry date the form takes, so past days are never picked. */
export const manilaToday = (now: Date = new Date()) => now.toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });

export function validateReturnForm(values: ReturnFormValues): ReturnFormErrors {
  const errors: ReturnFormErrors = {};
  if (values.orderLineIds.length === 0) errors.orderLineIds = "Choose at least one item to return.";
  if (!values.reason) errors.reason = "Choose a reason.";
  if (values.note.length > noteLimit) errors.note = `Note must be ${noteLimit} characters or fewer.`;
  else if (!notePattern.test(values.note)) errors.note = "Note cannot contain angle brackets or control characters.";
  if (values.photos.length < 1 || values.photos.length > maxPhotos) errors.photos = "Attach one to three photos.";
  else errors.photos = values.photos.map((photo) => evidenceFileError(photo, "photo")).find(Boolean);
  errors.video = values.video ? evidenceFileError(values.video, "video") : "Attach a video that shows the lot code and expiry date.";
  const missing = lotCodeProblems(values);
  if (missing.length > 0) {
    errors.lotCodes = missing.some((id) => !(values.lotCodes[id] ?? "").trim())
      ? "Enter the lot code of each item." : "Enter each lot code as printed on the label.";
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(values.expiryDate)) errors.expiryDate = "Enter the expiry date.";
  else if (values.expiryDate < manilaToday()) errors.expiryDate = "Choose today or a later date.";
  for (const key of Object.keys(errors) as (keyof ReturnFormErrors)[]) if (!errors[key]) delete errors[key];
  return errors;
}
