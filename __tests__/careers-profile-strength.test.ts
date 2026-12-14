import { describe, expect, it } from "vitest";

import { profileStrength } from "@/app/(careers)/careers/(portal)/profile/profile-strength";

const profile = { fullName: "Jane Doe", phone: "09171234567", location: "Cainta, Rizal", summary: null, skills: "", education: [], workHistory: [] };
const school = { school: "UP", qualification: "BS Food Science", fieldOfStudy: null, startedOn: "2018-06", completedOn: "2022-04" };
const job = { employer: "Bren Raphael's", title: "Baker", startedOn: "2022-06", endedOn: null, description: null };

describe("profileStrength", () => {
  it("is empty before a profile is saved", () => {
    const { percent, steps } = profileStrength({ documentCount: 0 });
    expect(percent).toBe(0);
    expect(steps.every((step) => !step.done)).toBe(true);
  });

  it("counts each completed part of the profile as a fifth", () => {
    expect(profileStrength({ profile, documentCount: 0 }).percent).toBe(20);
    expect(profileStrength({ profile, documentCount: 1 }).percent).toBe(40);
    expect(profileStrength({ profile: { ...profile, skills: "Baking" }, documentCount: 1 }).percent).toBe(60);
    expect(profileStrength({ profile: { ...profile, summary: "Cook", education: [school], workHistory: [job] }, documentCount: 1 }).percent).toBe(100);
  });

  it("does not count basic information without a valid phone and a location", () => {
    expect(profileStrength({ profile: { ...profile, phone: null }, documentCount: 0 }).percent).toBe(0);
    expect(profileStrength({ profile: { ...profile, phone: "12345" }, documentCount: 0 }).percent).toBe(0);
    expect(profileStrength({ profile: { ...profile, location: null }, documentCount: 0 }).percent).toBe(0);
  });

  it("ignores education and work history that break the rules, such as an end before the start", () => {
    const backwards = { ...school, startedOn: "2022-04", completedOn: "2018-06" };
    expect(profileStrength({ profile: { ...profile, education: [backwards], workHistory: [{ ...job, endedOn: "2020-01" }] }, documentCount: 0 }).percent).toBe(20);
    expect(profileStrength({ profile: { ...profile, education: [{ ...school, school: "" }] }, documentCount: 0 }).percent).toBe(20);
  });

  it("names the parts in the order the page lists them", () => {
    expect(profileStrength({ documentCount: 0 }).steps.map((step) => step.label)).toEqual([
      "Basic information",
      "Résumé uploaded",
      "Summary & skills",
      "Education",
      "Work history",
    ]);
  });
});
