"use server";

import { redirect } from "next/navigation";

import { allowAuthAttempt, authRateLimitMessage } from "@/lib/customer/auth-rate-limit";
import { careersApplicantAuth, careersSession, verifyApplicantEmail } from "@/lib/careers/auth";
import { emailedTokenField } from "@/lib/validators/careers";

export type ApplicantVerificationResult = "verified" | "expired" | "invalid";
export type ResendApplicantVerificationState = { message?: string };

/**
 * Verifies the emailed token. This is a Server Action on purpose: Neon signs the Applicant in when the token is accepted and the
 * session cookie has to be saved, which Next.js refuses while a page renders (the token would be spent and the page would fail).
 */
export async function confirmApplicantEmail(token: string | undefined): Promise<ApplicantVerificationResult> {
  const parsed = emailedTokenField.safeParse(token);
  if (!parsed.success) return "invalid";
  try {
    return await verifyApplicantEmail(parsed.data);
  } catch (error) {
    console.error("Verifying an Applicant email failed", error);
    return "invalid";
  }
}

/** Sends a new verification email to the signed-in Applicant's own address. An already verified Applicant goes on to their profile. */
export async function resendApplicantVerification(): Promise<ResendApplicantVerificationState> {
  const session = await careersSession();
  if (!session) redirect("/careers/signin");
  if (session.verified) redirect("/careers/profile");
  if (!(await allowAuthAttempt("resend-verification"))) return { message: authRateLimitMessage };
  try {
    await careersApplicantAuth.sendVerificationEmail(session.email);
  } catch (error) {
    console.error("Sending an Applicant verification email failed", error);
    return { message: "We could not send the email. Please try again in a moment." };
  }
  return { message: "We sent a new verification link. Check your inbox." };
}
