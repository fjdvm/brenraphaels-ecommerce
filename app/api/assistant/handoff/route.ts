import { createChatStore } from "@/lib/assistant/chat-store";
import { createCompleter } from "@/lib/assistant/model";
import { createOrderReader } from "@/lib/assistant/readers";
import { createHandoffStore, HandoffError, prepareHandoff } from "@/lib/assistant-handoff/handoff";
import { currentVisitor } from "@/lib/customer/current-visitor";
import { getDatabase } from "@/lib/db";
import { isSameOrigin } from "@/lib/security/same-origin";
import { assistantMinute } from "@/lib/assistant/rate-limit";
import { handoffRequest } from "@/lib/assistant/schemas";
import { readJsonBody } from "@/lib/http/json-body";

export const runtime = "nodejs";

/**
 * The Customer asked to hand their chat to the team. This writes the Handoff summary and shows it to them; it opens no Ticket
 * and tells the team nothing. `POST /api/assistant/handoff/send` does that, only when the Customer presses "Send to our team".
 */
export async function POST(request: Request) {
  const visitor = await currentVisitor();
  if (visitor.state !== "customer") return Response.json({ error: "Sign in to use the assistant." }, { status: 401 });
  if (!isSameOrigin(request)) return Response.json({ error: "Request origin is not allowed." }, { status: 403 });
  const body = await readJsonBody(request, handoffRequest);
  if (!body.ok) return body.response;
  const input = body.data;
  const db = getDatabase();
  try {
    const draft = await prepareHandoff(
      { customerId: visitor.customer.userId, chatId: input.chatId },
      { orders: createOrderReader(db), chats: createChatStore(db), handoffs: createHandoffStore(db), complete: createCompleter(), aiMinute: assistantMinute(visitor.customer.userId) },
    );
    return Response.json(draft);
  } catch (error) {
    if (error instanceof HandoffError) return Response.json({ error: error.message }, { status: 404 });
    console.error("Handoff summary failed", error);
    return Response.json({ error: "We couldn't prepare your note. Please try again." }, { status: 500 });
  }
}
