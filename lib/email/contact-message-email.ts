import type { ContactMessage } from "../contact/contact-message";
import { email as shopEmail } from "../site/store-info";
import { createBrevoTransport } from "./brevo-transport";
import { emailPanel, emailStrong, emailTextBody, escapeHtml, renderEmailLayout } from "./layout";

/** Emails a contact-form message to the shop; the Customer's address is the reply-to. */
export async function sendContactMessageEmail(message: ContactMessage) {
  const { transport, sender } = createBrevoTransport();
  const details = [
    ["Name", message.name || "(not given)"],
    ["Email", message.email],
    ["Phone", message.phone || "(not given)"],
    ["Topic", message.topic],
  ] as const;

  await transport.sendMail({
    from: sender,
    replyTo: { address: message.email, name: message.name },
    subject: `Contact form (${message.topic}): ${message.name || message.email}`,
    html: renderEmailLayout({
      preheader: message.comment.slice(0, 120),
      eyebrow: "Contact form",
      headline: `New message from ${message.name || message.email}`,
      subtitle: `Topic: ${message.topic}`,
      content: [
        emailPanel("From", details.map(([label, value]) => `${emailStrong(`${label}:`)} ${escapeHtml(value)}`)),
        emailTextBody(message.comment),
      ].join("\n"),
      helpText: "Reply to this email to answer the customer directly.",
    }),
    text: [
      ...details.map(([label, value]) => `${label}: ${value}`),
      "",
      message.comment,
    ].join("\n"),
    to: shopEmail,
  });
}
