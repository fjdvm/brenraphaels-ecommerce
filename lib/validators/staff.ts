import { z } from "zod";

import { multilineTextField, personNameCharacterPattern, personNameCharacterPatternMessage, textField } from "./fields";
import { cleanText, hasInvisibleCharacters } from "./sanitize";

/** Staff identity belongs to CREOMS; retain an opaque id and a display-name snapshot. */
export const staffAttribution = z.object({
  staffId: textField("Staff id", {
    min: 1,
    max: 256,
    pattern: /^[^\s<>]+$/u,
    patternMessage: "Staff id cannot contain whitespace or angle brackets",
    rejectInvisible: true,
  }),
  staffName: textField("Staff name", {
    min: 1,
    max: 256,
    pattern: personNameCharacterPattern,
    patternMessage: personNameCharacterPatternMessage,
    rejectInvisible: true,
  }),
});

/** Free text Staff type in CREOMS: anything but angle brackets, control and invisible formatting characters; tabs and line breaks are fine. */
export const staffTextPattern = /^[^<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\p{Cf}]*$/u;

/** A reason Staff write (why an Order was rejected, why the Delivery fee is refunded too): cleaned, line breaks kept. */
export function staffReasonField(label: string, max = 500) {
  return multilineTextField(label, {
    max,
    pattern: staffTextPattern,
    patternMessage: `${label} cannot contain angle brackets or control characters`,
  });
}

/** The name of the person who approved or recorded something, with the same rules as `staffName`. */
export function staffPersonNameField(label: string) {
  return textField(label, {
    min: 1,
    max: 200,
    pattern: personNameCharacterPattern,
    patternMessage: personNameCharacterPatternMessage,
    rejectInvisible: true,
  });
}

/** A bank or wallet transfer reference as Staff copy it: one line, no angle brackets or hidden characters. */
export function transferReferenceField(rules: { min: number; max: number; message?: string }) {
  const message = rules.message ?? `Enter the transfer reference, ${rules.min} to ${rules.max} characters.`;
  return z
    .string({ error: message })
    .max(10_000, message)
    // Tabs and line breaks from a pasted reference are only spacing; `cleanText` makes them single spaces.
    .refine((value) => !hasInvisibleCharacters(value.replace(/\s/g, " ")), message)
    .transform(cleanText)
    .pipe(z.string().min(rules.min, message).max(rules.max, message).regex(/^[^<>]*$/u, message));
}
