"use server";

import { resetCustomerPassword } from "@/lib/customer/password-reset";
import { ANONYMOUS, recordAudit } from "@/lib/audit/record";
import { neonPasswordResetAuth } from "@/lib/neon-auth/server";

export type ResetPasswordFormState = {
  status?: "reset" | "invalid-link" | "failed";
  fieldErrors?: Record<string, string[] | undefined>;
};

function text(value: FormDataEntryValue | null) {
  return typeof value === "string" ? value : "";
}

export async function submitResetPassword(
  _previousState: ResetPasswordFormState,
  formData: FormData,
): Promise<ResetPasswordFormState> {
  const result = await resetCustomerPassword(
    {
      token: text(formData.get("token")),
      password: text(formData.get("password")),
      confirmPassword: text(formData.get("confirmPassword")),
    },
    { auth: neonPasswordResetAuth },
  );

  if (result.status === "invalid-password") {
    return { fieldErrors: result.fieldErrors };
  }
  // The link names no account the shop can read, so the event is about the link; never the token or password.
  await recordAudit({
    action: "customer.password_reset_completed", outcome: result.status === "reset" ? "success" : "failure", actor: ANONYMOUS,
    target: { type: "password_reset_link", id: "reset", display_name: "Password reset link" },
    description: result.status === "reset" ? "A password was reset from an emailed link." : `A password reset failed: ${result.status === "invalid-link" ? "the link was invalid or expired" : "the password could not be changed"}.`,
    metadata: { status: result.status },
  });
  return { status: result.status };
}
