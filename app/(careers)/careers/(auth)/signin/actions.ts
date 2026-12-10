"use server";
import { redirect } from "next/navigation";
import { careersApplicantAuth } from "@/lib/careers/auth";
import { signInApplicant } from "@/lib/careers/identity";
export type ApplicantSignInState = {
  message?: string;
  /** The email is right but not verified yet: a next step, not an error, so the page shows it in green. */
  unverified?: boolean;
  fieldErrors?: Record<string, string[] | undefined>;
  values?: { email: string };
};

export async function submitApplicantSignIn(
  _previous: ApplicantSignInState,
  formData: FormData,
): Promise<ApplicantSignInState> {
  const email = String(formData.get("email") ?? "");
  const result = await signInApplicant({ email, password: String(formData.get("password") ?? "") }, { auth: careersApplicantAuth });
  if (result.status === "signed-in") redirect("/careers/profile");
  if (result.status === "unverified") return { unverified: true, message: "Almost there: open the verification link we emailed you, then sign in.", values: { email } };
  return { message: result.message, fieldErrors: "fieldErrors" in result ? result.fieldErrors : undefined, values: { email } };
}
