import { expect, test } from "vitest";

import { manilaToday, validateReturnForm, returnReasons } from "../lib/returns/return-form";
import { returnRequestInput } from "../lib/returns/return-input";

const valid = { orderLineIds: [1], reason: "spoiled", note: "", preferredResolution: "refund", photoUploadTokens: ["p1"], videoUploadToken: "v1",
  batchCode: "BR-2611-A", expiryDate: "2026-12-20" };

test("the shop's policy: damaged, defective or spoiled, with the lot code, expiry date, photos and a video", () => {
  expect(returnRequestInput.safeParse(valid).success).toBe(true);
  // Current clients send a lot code per item instead of one batch code.
  const { batchCode: _old, ...perItem } = valid;
  expect(returnRequestInput.safeParse({ ...perItem, orderLineIds: [1, 2], lotCodes: [{ orderLineId: 1, lotCode: "UBE-261205-02" }, { orderLineId: 2, lotCode: "UBH-1" }] }).success).toBe(true);
  expect(returnRequestInput.safeParse({ ...perItem, orderLineIds: [1, 2], lotCodes: [{ orderLineId: 1, lotCode: "UBE-261205-02" }] }).success).toBe(false);
  expect(returnRequestInput.safeParse({ ...perItem, lotCodes: [{ orderLineId: 9, lotCode: "UBE-1" }] }).success).toBe(false);
  expect(returnRequestInput.safeParse({ ...perItem, lotCodes: [{ orderLineId: 1, lotCode: "<b>" }] }).success).toBe(false);
  expect(returnReasons.map((r) => r.value)).toContain("spoiled");
  for (const key of ["batchCode", "expiryDate", "videoUploadToken"]) {
    const { [key]: _gone, ...rest } = valid as Record<string, unknown>;
    expect(returnRequestInput.safeParse(rest).success, key).toBe(false);
  }
  expect(returnRequestInput.safeParse({ ...valid, expiryDate: "2026-02-30" }).success).toBe(false);
  expect(returnRequestInput.safeParse({ ...valid, batchCode: "<b>" }).success).toBe(false);
});

test("the form says what is missing before anything uploads", () => {
  const form = { orderLineIds: [1], reason: "spoiled" as const, note: "", photos: [{ type: "image/jpeg", size: 1 }], video: null, lotCodes: {}, expiryDate: "" };
  expect(validateReturnForm(form)).toEqual({
    video: "Attach a video that shows the lot code and expiry date.",
    lotCodes: "Enter the lot code of each item.",
    expiryDate: "Enter the expiry date.",
  });
  expect(validateReturnForm({ ...form, video: { type: "video/mp4", size: 1 }, lotCodes: { 1: "BR-1" }, expiryDate: "2099-12-20" })).toEqual({});
  expect(validateReturnForm({ ...form, video: { type: "video/mp4", size: 1 }, lotCodes: { 1: "<b>" }, expiryDate: "2099-12-20" }).lotCodes)
    .toBe("Enter each lot code as printed on the label.");
});

test("the expiry date takes today or later, never a past day", () => {
  const form = { orderLineIds: [1], reason: "spoiled" as const, note: "", photos: [{ type: "image/jpeg", size: 1 }], video: { type: "video/mp4", size: 1 }, lotCodes: { 1: "BR-1" }, expiryDate: "2020-01-01" };
  expect(validateReturnForm(form).expiryDate).toBe("Choose today or a later date.");
  expect(validateReturnForm({ ...form, expiryDate: manilaToday() })).toEqual({});
});
