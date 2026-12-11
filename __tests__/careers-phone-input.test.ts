import { describe, expect, test } from "vitest";

import { restrictApplicantPhoneInput } from "@/lib/careers/phone-input";
import { applicantPhoneField } from "@/lib/validators/careers";

describe("Contact number typing", () => {
  test.each([
    ["09171234567", "09171234567"],
    ["0917abc1234567XYZ", "09171234567"],
    ["0998876532237463274BSFHJBS", "09988765322"],
    ["0917 123 4567", "09171234567"],
    ["+", "+"],
    ["+6", "+6"],
    ["+63", "+63"],
    ["+639171234567", "+639171234567"],
    ["+6391712345678999", "+639171234567"],
    ["+0912345678912", "09123456789"],
    ["+7", ""],
    ["12345", ""],
    ["081712345", "0"],
    ["+631", "+63"],
    ["+6391712345678", "+639171234567"],
    ["abc", ""],
  ])("keeps %j as %j", (typed, kept) => {
    expect(restrictApplicantPhoneInput(typed)).toBe(kept);
  });
});

describe("Contact number on Save", () => {
  test.each([
    ["09171234567", "09171234567"],
    ["+639171234567", "09171234567"],
    ["0917 123 4567", "09171234567"],
    ["", null],
  ])("accepts %j and stores %j", (value, stored) => {
    expect(applicantPhoneField.parse(value)).toBe(stored);
  });

  test.each(["+0912345678912", "0917123456", "091712345678", "08171234567", "0917abc4567", "+63917123456"])("refuses %j", (value) => {
    const result = applicantPhoneField.safeParse(value);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toContain("11 digits");
  });
});
