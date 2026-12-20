import { describe, expect, it, vi } from "vitest";

import { choiceFor, isElementary, otherFieldProblem } from "@/lib/careers/field-of-study";
import { joinName, nameCharactersOnly, splitName } from "@/lib/careers/person-name";
import { prepareResumeScan, resumeTicketIsValid, scanResume } from "@/lib/careers/resume-scan";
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

describe("résumé scan before a profile exists", () => {
  const secret = "s3cret";
  const files = { prepare: vi.fn().mockResolvedValue({ fileId: "f1", uploadUrl: "https://up" }), confirm: vi.fn().mockResolvedValue(undefined) };
  it("only prepares PDF, JPG or PNG and signs the file for this applicant", async () => {
    expect(await prepareResumeScan({ name: "cv.docx", contentType: "application/msword", size: 10 }, { applicantId: "a", secret, files })).toHaveProperty("message");
    const ready = await prepareResumeScan({ name: "cv.pdf", contentType: "application/pdf", size: 1000 }, { applicantId: "a", secret, files });
    expect(ready).toMatchObject({ fileId: "f1" });
    const ticket = (ready as { ticket: string }).ticket;
    expect(resumeTicketIsValid(secret, "a", "f1", ticket)).toBe(true);
    expect(resumeTicketIsValid(secret, "someone-else", "f1", ticket)).toBe(false);
  });
  it("refuses a forged ticket and removes the file after reading", async () => {
    const removal = { remove: vi.fn().mockResolvedValue(undefined) };
    const gateway = { suggest: vi.fn().mockResolvedValue({ summary: "Hi", workHistory: [], education: [], skills: [], certifications: [] }) };
    const bad = await scanResume({ fileId: "f1", ticket: "nope" }, { applicantId: "a", secret, files, removal, gateway });
    expect(bad.ok).toBe(false);
    expect(removal.remove).not.toHaveBeenCalled();
    const ready = (await prepareResumeScan({ name: "cv.pdf", contentType: "application/pdf", size: 1000 }, { applicantId: "a", secret, files })) as { ticket: string };
    const good = await scanResume({ fileId: "f1", ticket: ready.ticket }, { applicantId: "a", secret, files, removal, gateway });
    expect(good.ok).toBe(true);
    expect(removal.remove).toHaveBeenCalledWith("f1");
  });
});
