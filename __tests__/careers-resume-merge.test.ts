import { describe, expect, test } from "vitest";

import type { FormRows } from "@/lib/careers/profile-form-rows";
import { discardSuggestions, mergeSuggestions } from "@/lib/careers/resume-merge";
import type { ResumeSuggestions } from "@/lib/careers/resume-suggestions";

const empty: FormRows = { education: [], workHistory: [], skills: [], suggestedSkills: [] };
const suggestions = (over: Partial<ResumeSuggestions> = {}): ResumeSuggestions => ({
  summary: null,
  workHistory: [{ employer: "Jollibee", jobTitle: "Cashier", started: "2022-01", ended: "2023-06", description: "Handled orders." }],
  education: [{ school: "PUP", qualification: "BS Accountancy", fieldOfStudy: "Accounting", started: "2016-06", completed: "2020-03" }],
  skills: ["Cash handling"], certifications: ["Food Handler Certificate"], ...over,
});
const typedWork = { employer: "Mang Inasal", title: "Server", startedOn: "2020-01", endedOn: "", description: "" };

describe("merging suggestions into the profile form", () => {
  test("adds tagged work history and education, and puts skills and certifications in the Skills list", () => {
    const merged = mergeSuggestions(empty, suggestions());
    expect(merged.workHistory).toEqual([{ employer: "Jollibee", title: "Cashier", startedOn: "2022-01", endedOn: "2023-06", description: "Handled orders.", suggested: true }]);
    expect(merged.education).toEqual([{ school: "PUP", qualification: "BS Accountancy", fieldOfStudy: "Accounting", startedOn: "2016-06", completedOn: "2020-03", suggested: true }]);
    expect(merged.skills).toEqual(["Cash handling", "Food Handler Certificate"]);
    expect(merged.suggestedSkills).toEqual(["Cash handling", "Food Handler Certificate"]);
  });

  test("never changes or removes what the Applicant already has, even a half-typed entry", () => {
    const current: FormRows = { education: [], workHistory: [typedWork, { employer: "Half", title: "", startedOn: "", endedOn: "", description: "" }], skills: ["Baking"], suggestedSkills: [] };
    const merged = mergeSuggestions(current, suggestions());
    expect(merged.workHistory.slice(0, 2)).toEqual(current.workHistory);
    expect(merged.workHistory).toHaveLength(3);
    expect(merged.skills[0]).toBe("Baking");
  });

  test("leaves out a suggestion that repeats something they filled in", () => {
    const current: FormRows = {
      education: [{ school: "pup", qualification: "bs accountancy", fieldOfStudy: "", startedOn: "", completedOn: "" }],
      workHistory: [{ employer: "JOLLIBEE", title: "cashier", startedOn: "2022-01", endedOn: "", description: "My own words" }],
      skills: ["cash handling"], suggestedSkills: [],
    };
    const merged = mergeSuggestions(current, suggestions());
    expect(merged.education).toEqual(current.education);
    expect(merged.workHistory).toEqual(current.workHistory);
    expect(merged.skills).toEqual(["cash handling", "Food Handler Certificate"]);
  });

  test("turns a year alone into a month: January for a start, December for an end, never later than this month", () => {
    const year = new Date().getUTCFullYear();
    const merged = mergeSuggestions(empty, suggestions({
      workHistory: [],
      education: [
        { school: "PUP", qualification: "BS", fieldOfStudy: null, started: "2016", completed: "2020" },
        { school: "UP", qualification: "BA", fieldOfStudy: null, started: String(year), completed: String(year) },
      ],
    }));
    expect(merged.education[0]).toMatchObject({ startedOn: "2016-01", completedOn: "2020-12" });
    const now = new Date().toISOString().slice(0, 7);
    expect(merged.education[1]).toMatchObject({ startedOn: `${year}-01`, completedOn: `${year}-12` > now ? now : `${year}-12` });
  });

  test("drops an entry that fails the profile's rules instead of repairing it, and drops a future date", () => {
    const merged = mergeSuggestions(empty, suggestions({
      workHistory: [
        { employer: "<script>", jobTitle: "Cashier", started: "2022-01", ended: null, description: null },
        { employer: "Aling Nena", jobTitle: "Cook", started: "2019", ended: "2999-01", description: null },
      ],
      education: [{ school: "PUP", qualification: "BS", fieldOfStudy: null, started: "2020-05", completed: "2019-05" }],
      skills: ["<b>bold</b>", "x".repeat(101), "Plating"],
      certifications: [],
    }));
    expect(merged.workHistory).toEqual([{ employer: "Aling Nena", title: "Cook", startedOn: "2019-01", endedOn: "", description: "", suggested: true }]);
    expect(merged.education).toEqual([]);
    expect(merged.skills).toEqual(["Plating"]);
  });

  test("holds the profile's size limits", () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ employer: `Employer ${i}`, jobTitle: "Crew", started: "2020-01", ended: null, description: null }));
    expect(mergeSuggestions(empty, suggestions({ workHistory: many })).workHistory).toHaveLength(30);
  });

  test("discard removes every suggestion and keeps what was typed", () => {
    const current = mergeSuggestions({ education: [], workHistory: [typedWork], skills: ["Baking"], suggestedSkills: [] }, suggestions());
    const discarded = discardSuggestions(current);
    expect(discarded).toEqual({ education: [], workHistory: [typedWork], skills: ["Baking"], suggestedSkills: [] });
  });
});
