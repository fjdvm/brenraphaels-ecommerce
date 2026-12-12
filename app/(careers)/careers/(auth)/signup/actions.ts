"use server";
import { careersApplicantAuth } from "@/lib/careers/auth";
import { signUpApplicant } from "@/lib/careers/identity";
import { allowAuthAttempt, authRateLimitMessage } from "@/lib/customer/auth-rate-limit";
import { createVerificationResendStore } from "@/lib/customer/verification-resend-store";
import { getDatabase } from "@/lib/db";
import { emailField } from "@/lib/validators/fields";

export type ApplicantSignUpState = {
  /** How the last attempt ended; drives the shared loading card. */
  status?: "sent" | "exists" | "invalid" | "failed";
  message?: string;
  /** The address the link went to, for "Resend verification email". */
  email?: string;
  fieldErrors?: Record<string, string[] | undefined>;
  /** What was typed (never the passwords), so a rejected form keeps it. */
  values?: Record<string, string>;
};

/**
 * The design words two messages differently from the shared validators. Only the wording is swapped here, in the
 * Careers sign-up; what is accepted stays decided by the validators (lib/validators/fields.ts).
 */
const designCopy: Record<string, Record<string, string>> = {
  email: { "Enter a valid email address": "Enter a full email address, like name@gmail.com" },
  confirmPassword: { "Passwords do not match": "Passwords don’t match" },
};

function withDesignCopy(fieldErrors: Record<string, string[] | undefined>) {
  return Object.fromEntries(
    Object.entries(fieldErrors).map(([field, messages]) => [field, messages?.map((message) => designCopy[field]?.[message] ?? message)]),
  );
}

export async function submitApplicantSignUp(
  _previous: ApplicantSignUpState,
  formData: FormData,
): Promise<ApplicantSignUpState> {
  const values = {
    firstName: String(formData.get("firstName") ?? ""),
    middleName: String(formData.get("middleName") ?? ""),
    lastName: String(formData.get("lastName") ?? ""),
    suffix: String(formData.get("suffix") ?? ""),
    email: String(formData.get("email") ?? ""),
  };
  try {
    const result = await signUpApplicant(
      {
        firstName: String(formData.get("firstName") ?? ""),
        middleName: String(formData.get("middleName") ?? ""),
        lastName: String(formData.get("lastName") ?? ""),
        suffix: String(formData.get("suffix") ?? ""),
        email: String(formData.get("email") ?? ""),
        password: String(formData.get("password") ?? ""),
        confirmPassword: String(formData.get("confirmPassword") ?? ""),
      },
      { auth: careersApplicantAuth },
    );
    if (result.status === "invalid-input") {
      return { status: "invalid", message: "Check the highlighted fields.", fieldErrors: withDesignCopy(result.fieldErrors), values };
    }
    if (result.status === "exists") {
      return { status: "exists", email: result.email, message: `${result.email} already has an Applicant account. If it still needs verifying, we sent a new link there; otherwise, sign in.` };
    }
    return { status: "sent", email: result.email, message: `We sent a verification link to ${result.email}.` };
  } catch (error) {
    console.error("Applicant sign-up failed", error);
    return { status: "failed", message: "We couldn't create your Applicant account. Please try again.", values };
  }
}

export type ResendApplicantSignUpState = { message?: string };

/**
 * "Resend verification email" under the sign-up confirmation, before the Applicant can sign in. The reply is the same
 * whether or not the address needs verifying, so it never tells who has an account. One email per address a minute
 * (its own cooldown key, apart from the Customer's) on top of the shared per-visitor auth limit.
 */
export async function resendApplicantSignUpVerification(
  _previous: ResendApplicantSignUpState,
  formData: FormData,
): Promise<ResendApplicantSignUpState> {
  const email = emailField.safeParse(formData.get("email"));
  if (!email.success) return { message: "Enter a valid email address." };
  if (!(await allowAuthAttempt("resend-verification"))) return { message: authRateLimitMessage };
  const normalized = email.data.toLowerCase();
  const canResend = await createVerificationResendStore(getDatabase()).claimResend(`careers:${normalized}`, new Date());
  if (!canResend) return { message: "Please wait a minute before requesting another email." };
  try {
    await careersApplicantAuth.sendVerificationEmail(normalized);
  } catch (error) {
    // An address that is already verified, or unknown, ends here too; the reply stays the same.
    console.error("Resending an Applicant verification email failed", error);
  }
  return { message: "If that email needs verifying, we sent a new link." };
}
