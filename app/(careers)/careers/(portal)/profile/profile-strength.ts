import { educationEntrySchema, workHistoryEntrySchema, type ApplicantProfile } from "@/lib/careers/profile";
import { applicantFullNameField, applicantPhoneField, applicantSkillsField, applicantSummaryField } from "@/lib/validators/careers";

const valid = (schema: { safeParse(value: unknown): { success: boolean } }, value: unknown) => schema.safeParse(value).success;

/**
 * How much of the reusable Applicant profile is filled in, as a percentage and a checklist. Only valid data counts (QA, final defense): a step is
 * done when what is stored passes the same rules the form applies, so invalid or half-filled entries never raise the percentage.
 */
export function profileStrength({ profile, documentCount }: { profile?: ApplicantProfile; documentCount: number }) {
  const basic = Boolean(profile) && valid(applicantFullNameField, profile?.fullName) && Boolean(profile?.phone) && valid(applicantPhoneField, profile?.phone?.replace(/[\s-]/g, "")) && Boolean(profile?.location?.trim());
  const summary = Boolean(profile?.summary?.trim()) && valid(applicantSummaryField, profile?.summary);
  const skills = Boolean(profile?.skills.trim()) && valid(applicantSkillsField, profile?.skills);
  const steps = [
    { label: "Basic information", done: basic },
    { label: "Résumé uploaded", done: documentCount > 0 },
    { label: "Summary & skills", done: summary || skills },
    { label: "Education", done: (profile?.education ?? []).some((entry) => valid(educationEntrySchema, entry)) },
    { label: "Work history", done: (profile?.workHistory ?? []).some((entry) => valid(workHistoryEntrySchema, entry)) },
  ];
  return { percent: Math.round((steps.filter((step) => step.done).length / steps.length) * 100), steps };
}
