"use server";

import { redirect } from "next/navigation";

import { safeReturnPath, signedInLandingPath } from "@/lib/auth/route-access";
import { isDeletedCustomerEmail } from "@/lib/customer/delete-account";
import { signInCustomer } from "@/lib/customer/sign-in";
import { recordAccountAudit } from "@/lib/audit/record";
import { getDatabase } from "@/lib/db";
import { neonSignInAuth } from "@/lib/neon-auth/server";

export type SignInFormState = {
  message?: string;
  /** Set when the email must be verified before signing in. */
  unverifiedEmail?: string;
};

function text(value: FormDataEntryValue | null) {
  return typeof value === "string" ? value : "";
}

export async function submitSignIn(
  _previousState: SignInFormState,
  formData: FormData,
): Promise<SignInFormState> {
  const result = await signInCustomer(
    { email: text(formData.get("email")), password: text(formData.get("password")) },
    { auth: neonSignInAuth, isDeleted: (email) => isDeletedCustomerEmail(email, getDatabase()) },
  );

  // #841: every attempt is recorded under the account, never with the email or password.
  const email = text(formData.get("email"));
  if (result.status === "invalid") {
    await recordAccountAudit(email, "customer.sign_in_failed", "failure", (who) => `${who} could not sign in: wrong email or password.`, { reason: "invalid" });
    return { message: result.message };
  }
  if (result.status === "unverified") {
    await recordAccountAudit(email, "customer.sign_in_failed", "failure", (who) => `${who} could not sign in: the email is not verified yet.`, { reason: "unverified" });
    return { unverifiedEmail: result.email };
  }
  await recordAccountAudit(email, "customer.signed_in", "success", (who) => `${who} signed in.`);

  redirect(safeReturnPath(text(formData.get("next"))) ?? signedInLandingPath);
}
