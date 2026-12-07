import { scheduleStaffListChanged } from "@/lib/notifications/staff-lists";
import { createHandoffStore, HandoffError, sendHandoff } from "@/lib/assistant-handoff/handoff";
import { currentVisitor } from "@/lib/customer/current-visitor";
import { getDatabase } from "@/lib/db";
import { sendTicketCreatedEmail } from "@/lib/email/ticket-created-email";
import { scheduleStaffSignal } from "@/lib/notifications/staff-signal";
import { createTicketStore } from "@/lib/support/tickets";
import { handoffSendRequest } from "@/lib/assistant/schemas";
import { readJsonBody } from "@/lib/http/json-body";
import { isSameOrigin } from "@/lib/security/same-origin";
import { recordCustomerAudit } from "@/lib/audit/record";

export const runtime = "nodejs";

/** The Customer pressed "Send to our team": the one place a chat becomes a Ticket. */
export async function POST(request: Request) {
  const visitor = await currentVisitor();
  if (visitor.state !== "customer") return Response.json({ error: "Sign in to use the assistant." }, { status: 401 });
  if (!isSameOrigin(request)) return Response.json({ error: "Request origin is not allowed." }, { status: 403 });
  const body = await readJsonBody(request, handoffSendRequest);
  if (!body.ok) return body.response;
  const input = body.data;
  const tickets = createTicketStore(getDatabase());
  try {
    const { ticketId } = await sendHandoff(
      { customerId: visitor.customer.userId, chatId: input.chatId, summary: input.summary ?? undefined },
      { handoffs: createHandoffStore(getDatabase()), tickets },
    );
    scheduleStaffSignal("Ticket");
    scheduleStaffListChanged("tickets");
    // #841: the Customer approved the assistant's summary going to the team; never the chat or summary text.
    await recordCustomerAudit(visitor.customer, "assistant.handoff_sent", `Sent an Order assistant chat to the team as Ticket #${ticketId}.`,
      { target: { type: "support_ticket", id: String(ticketId), display_name: `Ticket #${ticketId}` }, metadata: { chatId: input.chatId, edited: Boolean(input.summary) }, idempotency_key: `assistant-handoff:${input.chatId}` });
    try {
      const ticket = await tickets.get(ticketId, visitor.customer.userId);
      if (ticket) await sendTicketCreatedEmail(visitor.customer.email, ticket);
    } catch (error) {
      console.error("Ticket-created email could not be sent", error);
    }
    return Response.json({ ticketId });
  } catch (error) {
    if (error instanceof HandoffError) return Response.json({ error: error.message }, { status: 400 });
    console.error("Sending the handoff failed", error);
    return Response.json({ error: "We couldn't send your note. Please try again." }, { status: 500 });
  }
}
