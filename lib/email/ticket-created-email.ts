import type { Ticket } from "../support/tickets";
import { createBrevoTransport, requiredEnvironment } from "./brevo-transport";
import { emailPanel, emailParagraph, emailStrong, escapeHtml, renderEmailLayout } from "./layout";

/** Sends the Customer confirmation that their Ticket was opened. */
export async function sendTicketCreatedEmail(recipient: string, ticket: Ticket) {
  const { transport, sender } = createBrevoTransport();
  const ticketUrl = `${requiredEnvironment("NEXT_PUBLIC_SITE_URL")}/support/${ticket.id}`;

  await transport.sendMail({
    from: sender,
    subject: `Ticket #${ticket.id} received`,
    html: renderEmailLayout({
      preheader: `We received your Ticket #${ticket.id}: ${ticket.subject}`,
      eyebrow: `Ticket #${ticket.id}`,
      headline: "We got your message",
      subtitle: "We will reply as soon as we can.",
      content: [
        emailParagraph("Thank you for contacting Bren Raphael's Support."),
        emailPanel("Your Ticket", [
          `${emailStrong("Subject:")} ${escapeHtml(ticket.subject)}`,
          `${emailStrong("Category:")} ${escapeHtml(ticket.category)}`,
          ...(ticket.orderId === null ? [] : [`${emailStrong("Order:")} #${ticket.orderId}`]),
        ]),
        emailParagraph("You can follow the conversation and add Messages any time."),
      ].join("\n"),
      button: { label: "View your Ticket", href: ticketUrl },
    }),
    text: [
      "Thank you for contacting Bren Raphael's Support.",
      "",
      `We received your Ticket #${ticket.id}: ${ticket.subject}`,
      `Category: ${ticket.category}`,
      ticket.orderId === null ? undefined : `Order: #${ticket.orderId}`,
      "",
      "We will reply as soon as we can. You can follow the conversation and add Messages any time.",
      "",
      `View your Ticket: ${ticketUrl}`,
    ]
      .filter((line) => line !== undefined)
      .join("\n"),
    to: recipient,
  });
}
