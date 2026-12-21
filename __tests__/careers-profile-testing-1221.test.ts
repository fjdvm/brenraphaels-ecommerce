import { describe, expect, it } from "vitest";

import { choiceFor, isElementary, otherFieldProblem } from "@/lib/careers/field-of-study";
import { joinName, nameCharactersOnly, splitName } from "@/lib/careers/person-name";
import { fieldOfStudyField } from "@/lib/validators/careers";

describe("name parts", () => {
  it("splits first, middle and last, and joins them back", () => {
    expect(splitName("Maria Luisa dela Cruz")).toEqual({ first: "Maria", middle: "Luisa dela", last: "Cruz" });
    expect(splitName("Jane Doe")).toEqual({ first: "Jane", middle: "", last: "Doe" });
    expect(splitName("Cher")).toEqual({ first: "Cher", middle: "", last: "" });
    expect(joinName({ first: " Jane ", middle: "", last: "Doe" })).toBe("Jane Doe");
  });
  it("keeps only the characters a name holds", () => expect(nameCharactersOnly("J4ne  O'Neil-Smith!")).toBe("Jne O'Neil-Smith"));
});

describe("field of study", () => {
  it("treats Elementary as not applicable", () => {
    expect(isElementary("Elementary")).toBe(true);
    expect(isElementary("Elementary Graduate")).toBe(true);
    expect(isElementary("Senior High School Diploma")).toBe(false);
  });
  it("shows listed, N/A and typed values as the right choice", () => {
    expect(choiceFor("Nursing")).toBe("Nursing");
    expect(choiceFor("N/A")).toBe("");
    expect(choiceFor("Underwater Basket Weaving")).toBe("Other");
  });
  it("limits an Other entry to 8 words and 80 characters", () => {
    expect(otherFieldProblem("one two three four five six seven eight nine")).toMatch(/8 words/);
    expect(otherFieldProblem("x".repeat(81))).toMatch(/80 characters/);
    expect(otherFieldProblem("Marine Biology")).toBeNull();
  });
  it("accepts N/A on the server and rejects long free text", () => {
    expect(fieldOfStudyField.parse("N/A")).toBe("N/A");
    expect(fieldOfStudyField.safeParse("a b c d e f g h i").success).toBe(false);
  });
});

