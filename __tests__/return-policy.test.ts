import { expect, test } from "vitest";

import { validateReturnForm, returnReasons } from "../lib/returns/return-form";
import { returnRequestInput } from "../lib/returns/return-input";

const valid = { orderLineIds: [1], reason: "spoiled", note: "", preferredResolution: "refund", photoUploadTokens: ["p1"], videoUploadToken: "v1",
  batchCode: "BR-2611-A", expiryDate: "2026-12-20" };

test("the shop's policy: damaged, defective or spoiled, with the batch code, expiry date, photos and a video", () => {
  expect(returnRequestInput.safeParse(valid).success).toBe(true);
  expect(returnReasons.map((r) => r.value)).toContain("spoiled");
  for (const key of ["batchCode", "expiryDate", "videoUploadToken"]) {
    const { [key]: _gone, ...rest } = valid as Record<string, unknown>;
    expect(returnRequestInput.safeParse(rest).success, key).toBe(false);
  }
  expect(returnRequestInput.safeParse({ ...valid, expiryDate: "2026-02-30" }).success).toBe(false);
  expect(returnRequestInput.safeParse({ ...valid, batchCode: "<b>" }).success).toBe(false);
});

test("the form says what is missing before anything uploads", () => {
  const form = { orderLineIds: [1], reason: "spoiled" as const, note: "", photos: [{ type: "image/jpeg", size: 1 }], video: null, preferredResolution: "refund" as const, batchCode: "", expiryDate: "" };
  expect(validateReturnForm(form)).toEqual({
    video: "Attach a video that shows the batch code and expiry date.",
    batchCode: "Enter the batch code printed on the label.",
    expiryDate: "Enter the expiry date printed on the label.",
  });
  expect(validateReturnForm({ ...form, video: { type: "video/mp4", size: 1 }, batchCode: "BR-1", expiryDate: "2026-12-20" })).toEqual({});
});
