import { describe, expect, it } from "vitest";

import { displayGovernmentId, formatGovernmentId, governmentIdField, type GovernmentIdKind } from "@/lib/validators/government-id";

const parse = (kind: GovernmentIdKind, value: unknown) => governmentIdField(kind).safeParse(value);
const error = (kind: GovernmentIdKind, value: unknown) => {
  const result = parse(kind, value);
  return result.success ? null : result.error.issues[0]?.message;
};

const formats: [GovernmentIdKind, string, string, string][] = [
  ["sss", "3412345678", "34-1234567-8", "SSS number must be 10 digits."],
  ["philhealth", "123456789012", "12-345678901-2", "PhilHealth number must be 12 digits."],
  ["pagibigMid", "123456789012", "1234-5678-9012", "Pag-IBIG MID must be 12 digits."],
  ["tin", "123456789", "123-456-789", "TIN must be 9 or 12 digits."],
];

describe.each(formats)("%s", (kind, digits, dashed, lengthMessage) => {
  it("is shown with its dashes", () => {
    expect(formatGovernmentId(kind, digits)).toBe(dashed);
  });
  it("keeps adding dashes as it is typed, never ending on one", () => {
    for (let length = 1; length <= digits.length; length++) {
      const shown = formatGovernmentId(kind, digits.slice(0, length));
      expect(shown.replace(/-/g, "")).toBe(digits.slice(0, length));
      expect(shown.endsWith("-")).toBe(false);
    }
  });
  it("accepts valid digits and stores digits only", () => {
    expect(parse(kind, digits)).toMatchObject({ success: true, data: digits });
  });
  it("accepts a pasted number that already has dashes and keeps its digits", () => {
    expect(parse(kind, dashed)).toMatchObject({ success: true, data: digits });
  });
  it("refuses a number that is too short", () => {
    expect(error(kind, digits.slice(0, 5))).toBe(lengthMessage);
  });
  it("refuses a number that is too long", () => {
    expect(error(kind, `${digits}1111`)).toBe(lengthMessage);
  });
  it("refuses letters and symbols with a message instead of stripping them", () => {
    expect(error(kind, `${digits.slice(0, 4)}ab${digits.slice(4)}`)).toMatch(/can only contain digits/);
    expect(error(kind, `${digits}#`)).toMatch(/can only contain digits/);
  });
  it("leaves an empty answer empty", () => {
    expect(parse(kind, "")).toMatchObject({ success: true, data: "" });
    expect(parse(kind, undefined)).toMatchObject({ success: true, data: "" });
  });
  it("shows a value with letters exactly as typed", () => {
    expect(displayGovernmentId(kind, "12ab")).toBe("12ab");
  });
});

describe("TIN", () => {
  it("has a twelve-digit layout too", () => {
    expect(formatGovernmentId("tin", "123456789012")).toBe("123-456-789-012");
    expect(parse("tin", "123-456-789-012")).toMatchObject({ success: true, data: "123456789012" });
  });
  it("refuses ten or eleven digits", () => {
    expect(error("tin", "1234567890")).toBe("TIN must be 9 or 12 digits.");
  });
});
