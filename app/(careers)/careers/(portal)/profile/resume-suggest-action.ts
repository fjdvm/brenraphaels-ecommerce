"use server";
import { careersSession } from "@/lib/careers/auth";
import { getCareersDatabase } from "@/lib/careers/db";
import { createApplicantDocumentStore } from "@/lib/careers/documents";
import { hasApplicantProfile } from "@/lib/careers/profile";
import { requestResumeSuggestions } from "@/lib/careers/resume-suggest";
import { createHrmsResumeSuggestionGateway, type ResumeSuggestions } from "@/lib/careers/resume-suggestions";

export type ResumeSuggestionResult = { suggestions: ResumeSuggestions } | { message: string };

/**
 * Asks HRMS for suggestions from the signed-in Applicant's newest résumé (server-side only: the browser never sees the gateway, and
 * neither side holds the AI provider key). Ownership comes from the session; the profile must already be saved. Nothing is stored.
 */
export async function suggestFromResume(): Promise<ResumeSuggestionResult> {
  const identity = await careersSession();
  if (!identity) return { message: "Please sign in to ask for suggestions." };
  const database = getCareersDatabase();
  if (!(await hasApplicantProfile(identity.userId, database))) return { message: "Save your profile first, then ask for suggestions." };
  const outcome = await requestResumeSuggestions(identity.userId, {
    gateway: createHrmsResumeSuggestionGateway(),
    resumeFileId: (applicantId) => createApplicantDocumentStore(database).latestResumeFileId(applicantId),
  });
  return outcome.ok ? { suggestions: outcome.suggestions } : { message: outcome.message };
}
