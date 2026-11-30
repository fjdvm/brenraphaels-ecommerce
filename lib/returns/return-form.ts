import { evidenceFileError, maxPhotos } from "./evidence-rules";

export const returnReasons = [
  { value: "damaged", label: "Damaged" },
  { value: "defective", label: "Defective" },
  { value: "spoiled", label: "Spoiled" },
  { value: "wrong item", label: "Wrong item" },
  { value: "other", label: "Other" },
] as const;
export type ReturnReason = (typeof returnReasons)[number]["value"];
export type PreferredResolution = "refund" | "replacement";

export type ReturnFormValues = {
  orderLineIds: number[];
  reason: ReturnReason | "";
  note: string;
  photos: { type: string; size: number }[];
  video: { type: string; size: number } | null;
  preferredResolution: PreferredResolution | "";
  batchCode: string;
  expiryDate: string;
};

export type ReturnFormErrors = Partial<Record<"orderLineIds" | "reason" | "note" | "photos" | "video" | "preferredResolution" | "batchCode" | "expiryDate", string>>;

const noteLimit = 2000;
const notePattern = /^[^<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/u;

/** Mirrors the server's rules so mistakes show before anything uploads. The server remains the authority. */
export function validateReturnForm(values: ReturnFormValues): ReturnFormErrors {
  const errors: ReturnFormErrors = {};
  if (values.orderLineIds.length === 0) errors.orderLineIds = "Choose at least one item to return.";
  if (!values.reason) errors.reason = "Choose a reason.";
  if (values.note.length > noteLimit) errors.note = `Note must be ${noteLimit} characters or fewer.`;
  else if (!notePattern.test(values.note)) errors.note = "Note cannot contain angle brackets or control characters.";
  if (values.photos.length < 1 || values.photos.length > maxPhotos) errors.photos = "Attach one to three photos.";
  else errors.photos = values.photos.map((photo) => evidenceFileError(photo, "photo")).find(Boolean);
  errors.video = values.video ? evidenceFileError(values.video, "video") : "Attach a video that shows the batch code and expiry date.";
  if (!values.preferredResolution) errors.preferredResolution = "Choose a refund or a replacement.";
  if (!values.batchCode.trim()) errors.batchCode = "Enter the batch code printed on the label.";
  else if (!/^[A-Za-z0-9 ./#-]{1,60}$/.test(values.batchCode.trim())) errors.batchCode = "Enter the batch code as printed on the label.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(values.expiryDate)) errors.expiryDate = "Enter the expiry date printed on the label.";
  for (const key of Object.keys(errors) as (keyof ReturnFormErrors)[]) if (!errors[key]) delete errors[key];
  return errors;
}
