"use server";

import { submitContactMessage } from "@/lib/contact/contact-message";
import { sendContactMessageEmail } from "@/lib/email/contact-message-email";
import { ANONYMOUS, recordAudit } from "@/lib/audit/record";
import { contactPageOpen } from "@/lib/site/contact-page";

export type ContactFormState = {
  sent?: boolean;
  message?: string;
  fieldErrors?: Record<string, string[] | undefined>;
};

function text(formData: FormData, name: string) {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

export async function sendContactMessage(
  _previousState: ContactFormState,
  formData: FormData,
): Promise<ContactFormState> {
  // The Contact page is hidden, so its form sends nothing; see lib/site/contact-page.ts.
  if (!contactPageOpen) return { message: "The contact form is not available." };
  const result = await submitContactMessage(
    {
      name: text(formData, "name"),
      email: text(formData, "email"),
      phone: text(formData, "phone"),
      topic: text(formData, "topic"),
      comment: text(formData, "comment"),
      website: text(formData, "website"),
    },
    { mailer: { send: sendContactMessageEmail } },
  );

  if (result.status === "invalid") {
    return { fieldErrors: result.fieldErrors };
  }
  // #841: that a message was sent and its topic; never the visitor's name, email, phone or text.
  await recordAudit({
    action: "contact.message_sent", outcome: result.status === "failed" ? "failure" : "success", actor: ANONYMOUS,
    target: { type: "contact_form", id: "contact", display_name: "Contact form" },
    description: result.status === "failed" ? "A contact message could not be sent." : "A visitor sent a contact message.",
    metadata: { topic: text(formData, "topic").slice(0, 60) },
  });
  if (result.status === "failed") {
    return {
      message:
        "We couldn't send your message. Please try again, or email us directly.",
    };
  }
  return { sent: true };
}
