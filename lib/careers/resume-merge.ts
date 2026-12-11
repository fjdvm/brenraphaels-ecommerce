import { applicantSkillsField } from "../validators/careers";
import { educationEntrySchema, workHistoryEntrySchema } from "./profile";
import type { EducationRow, FormRows, Suggested, WorkRow } from "./profile-form-rows";
import type { ResumeSuggestions } from "./resume-suggestions";

const MAX_EDUCATION = 20;
const MAX_WORK_HISTORY = 30;
const MAX_SKILL_LENGTH = 100; // The skills box limits a typed skill to this.
const MAX_SKILLS_TEXT = 2_000;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * A suggested date is kept as a month the profile accepts (`YYYY-MM`, not in the future). A résumé often gives only a year, and the
 * profile asks for a month, so a year alone becomes the first month of that year for a start and the last for an end or completion
 * (never later than this month). The Applicant can still change it: it is tagged as suggested.
 */
function month(value: string | null, edge: "start" | "end" = "start"): string {
  const now = new Date().toISOString().slice(0, 7);
  const full = value && /^(19|20)\d{2}$/.test(value.trim()) ? `${value.trim()}-${edge === "start" ? "01" : "12"}` : value;
  const capped = full && full > now && full.slice(0, 4) <= now.slice(0, 4) ? now : full;
  return capped && /^(19|20)\d{2}-(0[1-9]|1[0-2])$/.test(capped) && capped <= now ? capped : "";
}

/** Each suggested value is checked like typed input by the profile's own rules; an entry that fails is dropped, never repaired. */
function education(s: ResumeSuggestions["education"][number]): (EducationRow & Suggested) | null {
  const row = { school: s.school, qualification: s.qualification, fieldOfStudy: s.fieldOfStudy ?? "", startedOn: month(s.started), completedOn: month(s.completed, "end") };
  const parsed = educationEntrySchema.safeParse(row);
  if (!parsed.success) return null;
  return { school: parsed.data.school, qualification: parsed.data.qualification, fieldOfStudy: parsed.data.fieldOfStudy ?? "", startedOn: parsed.data.startedOn ?? "", completedOn: parsed.data.completedOn ?? "", suggested: true };
}
function work(s: ResumeSuggestions["workHistory"][number]): (WorkRow & Suggested) | null {
  const row = { employer: s.employer, title: s.jobTitle, startedOn: month(s.started), endedOn: month(s.ended, "end"), description: s.description ?? "" };
  const parsed = workHistoryEntrySchema.safeParse(row);
  if (!parsed.success) return null;
  return { employer: parsed.data.employer, title: parsed.data.title, startedOn: parsed.data.startedOn ?? "", endedOn: parsed.data.endedOn ?? "", description: parsed.data.description ?? "", suggested: true };
}
/** A skill is kept exactly as suggested or not at all. */
function skill(value: string): string | null {
  const parsed = applicantSkillsField.safeParse(value);
  return parsed.success && parsed.data === value.trim() && value.trim().length <= MAX_SKILL_LENGTH ? value.trim() : null;
}

/**
 * Adds the suggestions to what the Applicant has, tagged `suggested`. Nothing already there is changed or removed: an entry they
 * filled (even a half-typed one) stays as it is, and a suggestion that repeats one of theirs is left out. Certifications join the
 * Skills list. Name, email, mobile and birthday are not in the suggestions at all.
 */
export function mergeSuggestions(current: FormRows, suggestions: ResumeSuggestions): FormRows {
  const educationRows = [...current.education];
  for (const entry of suggestions.education) {
    const row = education(entry);
    if (!row || educationRows.length >= MAX_EDUCATION) continue;
    if (educationRows.some((existing) => same(existing.school, row.school) && same(existing.qualification, row.qualification))) continue;
    educationRows.push(row);
  }
  const workRows = [...current.workHistory];
  for (const entry of suggestions.workHistory) {
    const row = work(entry);
    if (!row || workRows.length >= MAX_WORK_HISTORY) continue;
    if (workRows.some((existing) => same(existing.employer, row.employer) && same(existing.title, row.title) && existing.startedOn === row.startedOn)) continue;
    workRows.push(row);
  }
  const skills = [...current.skills];
  const suggestedSkills = [...current.suggestedSkills];
  for (const candidate of [...suggestions.skills, ...suggestions.certifications]) {
    const value = skill(candidate);
    if (!value || skills.some((existing) => same(existing, value))) continue;
    if ([...skills, value].join(", ").length > MAX_SKILLS_TEXT) continue;
    skills.push(value);
    suggestedSkills.push(value);
  }
  return { education: educationRows, workHistory: workRows, skills, suggestedSkills };
}

/** Removes every suggestion in one go, leaving whatever the Applicant typed. */
export function discardSuggestions(current: FormRows): FormRows {
  return {
    education: current.education.filter((row) => !row.suggested),
    workHistory: current.workHistory.filter((row) => !row.suggested),
    skills: current.skills.filter((value) => !current.suggestedSkills.some((suggested) => same(suggested, value))),
    suggestedSkills: [],
  };
}
