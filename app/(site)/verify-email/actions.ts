"use server";

import { scheduleStaffListChanged } from "@/lib/notifications/staff-lists";
import { verifyTurnstile, turnstileErrorMessage } from "@/lib/customer/turnstile";

import { allowAuthAttempt, authRateLimitMessage } from "@/lib/customer/auth-rate-limit";

import { scheduleStaffSignal } from "@/lib/notifications/staff-signal";

import {
  resendCustomerVerification,
  verifyCustomerEmail,
} from "@/lib/customer/email-verification";
import { createVerificationResendStore } from "@/lib/customer/verification-resend-store";
import { createVerificationTokenStore } from "@/lib/customer/verification-token-store";
import { getDatabase } from "@/lib/db";
import { emailField } from "@/lib/validators/fields";
import { neonVerificationAuth, getVisitorSession } from "@/lib/neon-auth/server";
import { restoreReturningCustomer } from "@/lib/customer/returning-customer";
import { createWelcomeEmailStore } from "@/lib/customer/sign-up";
import { sendWelcomeBackEmail } from "@/lib/email/welcome-back-email";
import { auditProfileEvent } from "@/lib/customer/profile-audit-server";
import { recordAccountAudit, recordCustomerAudit } from "@/lib/audit/record";

export type ResendVerificationState = {
  message?: string;
};

export async function confirmVerificationEmail(token: string | undefined) {
  const result = await verifyCustomerEmail(token, {
    auth: neonVerificationAuth,
    now: new Date(),
    tokenStore: createVerificationTokenStore(getDatabase()),
  });
  if (result === "verified") {
    scheduleStaffSignal("Customer");
    scheduleStaffListChanged("customers");
    // A Deleted Customer who signed up again is restored only now, once the
    // email is verified. A failure here must not fail the verification.
    try {
      const visitor = await getVisitorSession();
      if (visitor) await recordCustomerAudit({ userId: visitor.userId }, "customer.email_verified", "Verified the email address.");
      if (visitor) {
        await restoreReturningCustomer(visitor.email, visitor.userId, {
          db: getDatabase(),
          audit: auditProfileEvent,
          welcomeBack: { store: createWelcomeEmailStore(getDatabase()), send: sendWelcomeBackEmail },
        });
      }
    } catch (error) {
      console.error("Restoring a Returning Customer failed", error);
    }
  }
  return result;
}

export async function resendVerificationEmail(
  _previousState: ResendVerificationState,
  formData: FormData,
): Promise<ResendVerificationState> {
  if (!(await verifyTurnstile(formData))) {
    return { message: turnstileErrorMessage };
  }

  if (!(await allowAuthAttempt("resend-verification"))) {
    return { message: authRateLimitMessage };
  }

  const email = emailField.safeParse(formData.get("email"));
  if (!email.success) {
    return { message: "Enter a valid email address." };
  }

  const result = await resendCustomerVerification(email.data, {
    auth: neonVerificationAuth,
    resendStore: createVerificationResendStore(getDatabase()),
    now: new Date(),
  });

  if (result === "sent") await recordAccountAudit(email.data, "customer.verification_resent", "success", (who) => `${who} asked for a new verification link.`);
  return result === "sent"
    ? { message: "If that email needs verification, we sent a new link." }
    : { message: "Please wait a minute before requesting another email." };
}
