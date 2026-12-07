import { existsSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

import { RELATIONSHIPS, relationshipField, relationshipMessage } from "@/lib/careers/relationships";
import { validateOfferDetails } from "@/lib/careers/offer-details";

// A copy of `RELATIONSHIPS` in the HRMS repo's `lib/employee-fields.ts`. Change both together.
const hrmsRelationships = ["Spouse", "Partner", "Parent", "Child", "Sibling", "Grandparent", "Relative", "Guardian", "Friend", "Other"];

describe("emergency-contact relationships", () => {
  test("are exactly HRMS's list, in its order", () => {
    expect([...RELATIONSHIPS]).toEqual(hrmsRelationships);
  });

  // Runs only where the HRMS checkout sits beside this one, so a change on either side is caught.
  test.skipIf(!existsSync("../hrms/lib/employee-fields.ts"))("still match the HRMS source", () => {
    const source = readFileSync("../hrms/lib/employee-fields.ts", "utf8");
    const listed = /export const RELATIONSHIPS = \[([^\]]*)\]/.exec(source)?.[1]?.match(/"([^"]+)"/g)?.map((item) => item.slice(1, -1));
    expect(listed).toEqual([...RELATIONSHIPS]);
  });

  test.each(hrmsRelationships)("accepts %s", (option) => {
    expect(relationshipField.safeParse(option)).toMatchObject({ success: true, data: option });
  });

  test.each(["Mother", "Kuya", "parent", "Spouse!", "1", "Parent, Child"])("rejects %s with a clear message", (value) => {
    const result = relationshipField.safeParse(value);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe(relationshipMessage);
  });

  test("leaves an empty answer empty", () => {
    expect(relationshipField.safeParse("")).toMatchObject({ success: true, data: "" });
    expect(relationshipField.safeParse(undefined)).toMatchObject({ success: true, data: "" });
  });

  test("the offer details refuse a typed relationship and name the field", () => {
    const base = { emergencyFirstName: "Maria", emergencyLastName: "Santos" };
    expect(validateOfferDetails({ ...base, emergencyRelationship: "Mother" })).toMatchObject({ ok: false, errors: { emergencyRelationship: relationshipMessage } });
    expect(validateOfferDetails({ ...base, emergencyRelationship: "Parent" })).toMatchObject({ ok: true, details: { emergencyRelationship: "Parent" } });
  });
});
