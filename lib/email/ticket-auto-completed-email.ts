import type { Ticket } from "../support/tickets";
import { createBrevoTransport, requiredEnvironment } from "./brevo-transport";
import { emailParagraph, renderEmailLayout } from "./layout";

/** The completed-Ticket email: two paragraphs and a link to open a new Ticket. */
export function renderTicketDoneEmail(ticket: Pick<Ticket, "id">, lines: [string, string], newTicketUrl: string) {
  return {
    html: renderEmailLayout({
      preheader: lines[1],
      eyebrow: `Ticket #${ticket.id}`,
      headline: "Your Ticket is completed",
      subtitle: "We're glad we could help.",
      content: [...lines.map(emailParagraph), emailParagraph("If something else comes up, you can open a new Ticket any time.")].join("\n"),
      button: { label: "Open a new Ticket", href: newTicketUrl },
    }),
    text: [lines[0], "", lines[1], "", "If something else comes up, you can open a new Ticket any time:", newTicketUrl].join("\n"),
  };
}

/** Tells the Customer their Resolved Ticket was completed after 3 days without a reply. */
export async function sendTicketAutoCompletedEmail(recipient: string, ticket: Ticket) {
  const { transport, sender } = createBrevoTransport();
  const message = renderTicketDoneEmail(ticket, [
    "Thank you for contacting us. We're glad we could help.",
    `Your Ticket #${ticket.id} (${ticket.subject}) was marked resolved and has been closed after 3 days without a reply, so it is now completed.`,
  ], `${requiredEnvironment("NEXT_PUBLIC_SITE_URL")}/support/new`);
  await transport.sendMail({ from: sender, subject: `Ticket #${ticket.id} completed`, ...message, to: recipient });
}
