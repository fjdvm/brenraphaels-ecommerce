"use server";

import { recordCustomerAudit } from "@/lib/audit/record";
import { requireCustomer } from "@/lib/customer/current-visitor";
import { requestCustomerPasswordReset } from "@/lib/customer/password-reset";
import { neonPasswordResetAuth } from "@/lib/neon-auth/server";

export type PasswordResetEmailState = {
  sent?: boolean;
};

/** Emails the signed-in Customer a link to choose a new password. */
export async function requestPasswordResetEmail(
  _previousState: PasswordResetEmailState,
): Promise<PasswordResetEmailState> {
  void _previousState;
  const customer = await requireCustomer();
  await requestCustomerPasswordReset(customer.email, { auth: neonPasswordResetAuth });
  await recordCustomerAudit(customer, "customer.password_reset_requested", "Asked for a link to change the password.");
  return { sent: true };
}
