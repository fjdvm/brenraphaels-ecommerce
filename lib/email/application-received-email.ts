import { createBrevoTransport } from "./brevo-transport";
import { emailPanel, emailParagraph, emailStrong, renderEmailLayout } from "./layout";

/** Sends confirmation after the Application is saved in the shared Careers database. */
export async function sendApplicationReceivedEmail(recipient: string, application: { referenceNumber: string; jobTitle: string }) {
  const { transport, sender } = createBrevoTransport();
  await transport.sendMail({
    from: sender,
    to: recipient,
    subject: `Application received — ${application.referenceNumber}`,
    html: renderEmailLayout({
      preheader: `We received your Application for ${application.jobTitle}.`,
      eyebrow: "Careers",
      headline: "Application received",
      subtitle: `Thank you for applying for ${application.jobTitle}.`,
      content: [
        emailParagraph("Thank you for applying to Bren Raphael's."),
        emailParagraph(`We received your Application for ${application.jobTitle}.`),
        emailPanel("Reference number", [emailStrong(application.referenceNumber), "Keep this Reference number for your records."]),
      ].join("\n"),
    }),
    text: [
      "Thank you for applying to Bren Raphael's.",
      "",
      `We received your Application for ${application.jobTitle}.`,
      `Your permanent Reference number is ${application.referenceNumber}.`,
      "Keep this Reference number for your records.",
    ].join("\n"),
  });
}
