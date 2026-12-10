"use server";

import { redirect } from "next/navigation";

import { profilePath } from "@/lib/auth/route-access";
import { completeCustomerProfile } from "@/lib/customer/complete-profile";
import { completeProfileFormValues } from "@/lib/customer/complete-profile-schema";
import { requireVisitorNeedingDetails } from "@/lib/customer/current-visitor";
import { createCustomerStore, createWelcomeEmailStore, sendWelcomeEmailOnce } from "@/lib/customer/sign-up";
import { auditProfileEvent } from "@/lib/customer/profile-audit-server";
import { recordCustomerAudit } from "@/lib/audit/record";
import { sendWelcomeEmail } from "@/lib/email/welcome-email";
import { scheduleStaffListChanged } from "@/lib/notifications/staff-lists";
import { scheduleStaffSignal } from "@/lib/notifications/staff-signal";
import { getDatabase } from "@/lib/db";

export type CompleteProfileFormResult = {
  message?: string;
  fieldErrors?: Record<string, string[] | undefined>;
};

export async function submitCompleteProfile(
  formData: FormData,
): Promise<CompleteProfileFormResult> {
  // Server actions are public endpoints, so the page's guard is repeated here.
  const visitor = await requireVisitorNeedingDetails();

  let result;
  try {
    result = await completeCustomerProfile(completeProfileFormValues(formData), {
      identity: visitor,
      customerStore: createCustomerStore(getDatabase()),
    });
  } catch (error) {
    console.error("Completing a Customer profile failed", error);
    return { message: "We couldn't save your details. Please try again." };
  }

  if (result.status === "invalid") {
    return { fieldErrors: result.fieldErrors };
  }

  if (result.status === "email-taken") {
    return {
      message:
        "This email already belongs to another Customer, so we couldn't save your details. Please contact us for help.",
    };
  }

  if (result.status === "completed") {
    await recordCustomerAudit({ userId: visitor.userId }, "customer.profile_completed", "Completed the account details.");
    // A Customer who signed up with Google becomes a Customer only here: CREOMS hears of them, and the one welcome
    // email goes out (a claim per Customer, so an email sign-up that already got it gets none).
    scheduleStaffSignal("Customer");
    scheduleStaffListChanged("customers");
    await sendWelcomeEmailOnce(
      { customerId: visitor.userId, email: visitor.email.toLowerCase(), firstName: result.firstName },
      { store: createWelcomeEmailStore(getDatabase()), send: sendWelcomeEmail, audit: auditProfileEvent },
    );
  }

  redirect(profilePath);
}
