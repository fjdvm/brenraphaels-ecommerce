import { optionalTextField } from "./fields";

/** The government ID numbers Careers and HRMS collect, each as the dash-separated groups it is written in. */
export const governmentIdKinds = {
  sss: { label: "SSS number", groups: { 10: [2, 7, 1] } },
  philhealth: { label: "PhilHealth number", groups: { 12: [2, 9, 1] } },
  pagibigMid: { label: "Pag-IBIG MID", groups: { 12: [4, 4, 4] } },
  tin: { label: "TIN", groups: { 9: [3, 3, 3], 12: [3, 3, 3, 3] } },
} as const;

export type GovernmentIdKind = keyof typeof governmentIdKinds;

const lengthsOf = (kind: GovernmentIdKind) => Object.keys(governmentIdKinds[kind].groups).map(Number);
/** Only digits, with dashes or spaces allowed between them (a pasted number may already carry dashes). */
export const governmentIdCharacters = /^[0-9][0-9 -]*$/;
export const hasOnlyGovernmentIdCharacters = (value: string) => value === "" || governmentIdCharacters.test(value);

export const governmentIdDigitsMessage = (kind: GovernmentIdKind) => `${governmentIdKinds[kind].label} can only contain digits.`;
export const governmentIdLengthMessage = (kind: GovernmentIdKind) => `${governmentIdKinds[kind].label} must be ${lengthsOf(kind).join(" or ")} digits.`;

export const digitsOf = (value: string) => value.replace(/\D/g, "");

/**
 * Writes digits the way the ID is printed, adding each dash only once a digit follows it, so it works while typing.
 * Digit counts that do not fit a known length (still being typed) use the shortest layout that can hold them.
 */
export function formatGovernmentId(kind: GovernmentIdKind, value: string): string {
  const digits = digitsOf(value);
  const layouts = governmentIdKinds[kind].groups as Record<number, readonly number[]>;
  const length = lengthsOf(kind).find((candidate) => digits.length <= candidate) ?? Math.max(...lengthsOf(kind));
  const groups = layouts[length] ?? [];
  const parts: string[] = [];
  let start = 0;
  for (const size of groups) {
    if (start >= digits.length) break;
    parts.push(digits.slice(start, start + size));
    start += size;
  }
  if (start < digits.length) parts.push(digits.slice(start));
  return parts.join("-");
}

/** What an input shows: formatted when it holds only digits and separators, otherwise exactly as given (never silently stripped). */
export const displayGovernmentId = (kind: GovernmentIdKind, value: string) =>
  hasOnlyGovernmentIdCharacters(value) ? formatGovernmentId(kind, value) : value;

/** Optional: empty stays empty; anything else must be digits (dashes and spaces allowed) of a valid length, and is stored as digits only. */
export function governmentIdField(kind: GovernmentIdKind) {
  return optionalTextField({ max: 30, pattern: governmentIdCharacters, patternMessage: governmentIdDigitsMessage(kind) })
    .refine((value) => value === "" || lengthsOf(kind).includes(digitsOf(value).length), governmentIdLengthMessage(kind))
    .transform(digitsOf);
}
