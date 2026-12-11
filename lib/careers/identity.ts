import { z } from "zod";
import { emailedTokenField, signInPasswordField } from "../validators/careers";
import { composeFullName, confirmPasswordField, emailField, nameTextField, optionalNameField, optionalNameSuffixField, passwordField, passwordsMatch, personNameCharacterPattern, personNameCharacterPatternMessage } from "../validators/fields";
const applicantNameMaximumLength = 100;
const applicantNameField = (label: string) => nameTextField(label, { min: 1, max: applicantNameMaximumLength, pattern: personNameCharacterPattern, patternMessage: personNameCharacterPatternMessage });
const applicantNameFields = { firstName: applicantNameField("First name"), middleName: optionalNameField({ max: applicantNameMaximumLength, pattern: personNameCharacterPattern, patternMessage: personNameCharacterPatternMessage }), lastName: applicantNameField("Last name"), suffix: optionalNameSuffixField };
const signUpSchema = passwordsMatch(z.object({ ...applicantNameFields, email: emailField, password: passwordField, confirmPassword: confirmPasswordField }));
const signInSchema = z.object({ email: emailField, password: signInPasswordField });
const resetPasswordSchema = passwordsMatch(z.object({ password: passwordField, confirmPassword: confirmPasswordField }));
export type ApplicantAuth = { createLogin(input: { name: string; email: string; password: string }): Promise<void>; signIn(input: { email: string; password: string }): Promise<"signed-in" | "invalid" | "unverified">; sendVerificationEmail(email: string): Promise<void>; requestPasswordReset(email: string): Promise<void>; resetPassword(input: { token: string; newPassword: string }): Promise<"reset" | "invalid"> };
/** Neon Auth already has a login for this email; sign-up resends the verification link instead of failing. */
export class ApplicantLoginExistsError extends Error {
  constructor(message = "An Applicant login already exists for this email.") { super(message); this.name = "ApplicantLoginExistsError"; }
}
/**
 * Creates the Applicant's login, then asks for the verification email. Once the login exists, sign-up has succeeded: Neon Auth
 * sends a verification email on sign-up itself, so a failed extra send is only logged (the Applicant can resend from Verify email)
 * and never reported as "couldn't create your account" while a verification email is already on its way. Trying again with an
 * email that already has a login (for example after an earlier attempt that did create it) resends the link rather than failing.
 */
export async function signUpApplicant(input: z.input<typeof signUpSchema>, dependencies: { auth: ApplicantAuth }) {
  const parsed = signUpSchema.safeParse(input);
  if (!parsed.success) return { status: "invalid-input" as const, fieldErrors: z.flattenError(parsed.error).fieldErrors };
  const email = parsed.data.email.toLowerCase();
  const name = composeFullName(parsed.data);
  let existing = false;
  try {
    await dependencies.auth.createLogin({ name, email, password: parsed.data.password });
  } catch (error) {
    if (!(error instanceof ApplicantLoginExistsError)) throw error;
    existing = true;
  }
  try {
    await dependencies.auth.sendVerificationEmail(email);
  } catch (error) {
    console.error("Applicant verification email could not be re-sent after sign-up", error);
  }
  return existing ? { status: "exists" as const, email } : { status: "sent" as const, email };
}
export async function signInApplicant(input: z.input<typeof signInSchema>, dependencies: { auth: ApplicantAuth }) { const parsed = signInSchema.safeParse(input); if (!parsed.success) return { status: "invalid" as const, message: "Check the highlighted fields.", fieldErrors: z.flattenError(parsed.error).fieldErrors }; const email = parsed.data.email.toLowerCase(); const result = await dependencies.auth.signIn({ email, password: parsed.data.password }); if (result === "signed-in") return { status: "signed-in" as const }; if (result === "unverified") return { status: "unverified" as const, email }; return { status: "invalid" as const, message: "Email or password is incorrect." }; }
export async function requestApplicantPasswordReset(email: string, dependencies: { auth: ApplicantAuth }) { const parsed = emailField.safeParse(email); if (!parsed.success) return { status: "invalid-email" as const, message: parsed.error.issues[0].message, fieldErrors: { email: [parsed.error.issues[0].message] } }; try { await dependencies.auth.requestPasswordReset(parsed.data.toLowerCase()); } catch (error) { console.error("Applicant password reset request failed", error); } return { status: "requested" as const }; }
export async function resetApplicantPassword(input: { token?: string; password: string; confirmPassword: string }, dependencies: { auth: ApplicantAuth }) { const token = emailedTokenField.safeParse(input.token); if (!token.success) return { status: "invalid-link" as const }; const parsed = resetPasswordSchema.safeParse(input); if (!parsed.success) return { status: "invalid-password" as const, fieldErrors: z.flattenError(parsed.error).fieldErrors }; try { return (await dependencies.auth.resetPassword({ token: token.data, newPassword: parsed.data.password })) === "reset" ? { status: "reset" as const } : { status: "invalid-link" as const }; } catch (error) { console.error("Applicant password reset failed", error); return { status: "failed" as const }; } }
