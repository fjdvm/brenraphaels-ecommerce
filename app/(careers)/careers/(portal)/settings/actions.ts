"use server";

import { redirect } from "next/navigation";

import { liveAccountDeletion } from "@/lib/careers/account-deletion-live";
import { signOutApplicant } from "@/lib/careers/auth";
import { requireApplicant } from "@/lib/careers/current-applicant";
import { employeeDeletionMessage, isCurrentEmployee } from "@/lib/careers/current-employee";
import { getCareersDatabase } from "@/lib/careers/db";

export type DeleteApplicantAccountState = {
  /** Applications still in progress, listed so the Applicant knows what to finish or withdraw first. */
  blockers?: { referenceNumber: string; status: string }[];
  error?: string;
};

const tryAgain = "We couldn't delete your account. Please try again in a moment.";

/**
 * Deletes the signed-in Applicant's Careers account (documents, education, work history and the login; finished
 * Applications stay with HR under a blanked name), then signs them out. Never optimistic: the page waits for this.
 */
export async function deleteApplicantAccount(): Promise<DeleteApplicantAccountState> {
  const applicant = await requireApplicant();
  let result;
  try {
    // The page already hides the button for an Employee; this is the check that counts.
    if (await isCurrentEmployee(getCareersDatabase(), applicant.email)) return { error: employeeDeletionMessage };
    result = await liveAccountDeletion().deleteOwn(applicant.userId);
  } catch (error) {
    console.error("Applicant account deletion failed", error);
    return { error: tryAgain };
  }
  if (result.status === "blocked") return { blockers: result.applications };
  if (result.status === "held") return { error: "HR is keeping your applications on hold for now, so your account can't be deleted yet. Please contact us." };
  if (result.status === "pending") return { error: tryAgain };
  // The login is already gone, so Neon may refuse the sign-out; the session cookies are cleared either way.
  await signOutApplicant().catch((error: unknown) => console.error("Signing out a deleted Applicant failed", error));
  redirect("/careers");
}
