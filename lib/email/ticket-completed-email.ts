import type { Ticket } from "../support/tickets";
import { createBrevoTransport, requiredEnvironment } from "./brevo-transport";
import { renderTicketDoneEmail } from "./ticket-auto-completed-email";

/** Thanks the Customer after they complete their Ticket. */
export async function sendTicketCompletedEmail(recipient: string, ticket: Ticket) {
  const { transport, sender } = createBrevoTransport();
  const message = renderTicketDoneEmail(ticket, [
    "Thank you for letting us know. We're glad we could help.",
    `Your Ticket #${ticket.id} (${ticket.subject}) is now completed.`,
  ], `${requiredEnvironment("NEXT_PUBLIC_SITE_URL")}/support/new`);
  await transport.sendMail({ from: sender, subject: `Ticket #${ticket.id} completed`, ...message, to: recipient });
}
