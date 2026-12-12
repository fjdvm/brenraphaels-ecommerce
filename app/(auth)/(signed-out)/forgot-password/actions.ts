"use server";

import { verifyTurnstile, turnstileErrorMessage } from "@/lib/customer/turnstile";

import { allowAuthAttempt, authRateLimitMessage } from "@/lib/customer/auth-rate-limit";

import { requestCustomerPasswordReset } from "@/lib/customer/password-reset";
import { recordAccountAudit } from "@/lib/audit/record";
import { neonPasswordResetAuth } from "@/lib/neon-auth/server";

export type ForgotPasswordFormState = {
  /** Set once a request was made; the same for every email. */
  requestedEmail?: string;
  message?: string;
};

export async function submitForgotPassword(
  _previousState: ForgotPasswordFormState,
  formData: FormData,
): Promise<ForgotPasswordFormState> {
  if (!(await verifyTurnstile(formData))) {
    return { message: turnstileErrorMessage };
  }

  if (!(await allowAuthAttempt("forgot-password"))) {
    return { message: authRateLimitMessage };
  }

  const email = formData.get("email");
  const result = await requestCustomerPasswordReset(
    typeof email === "string" ? email : "",
    { auth: neonPasswordResetAuth },
  );

  if (result.status === "invalid-email") {
    return { message: result.message };
  }
  await recordAccountAudit(String(email), "customer.password_reset_requested", "success", (who) => `${who} asked for a password reset link.`);
  return { requestedEmail: String(email).trim() };
}
