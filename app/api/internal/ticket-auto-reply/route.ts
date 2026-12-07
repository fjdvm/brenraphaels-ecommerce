import { z } from "zod";

import { createChatStore } from "@/lib/assistant/chat-store";
import { createCompleter } from "@/lib/assistant/model";
import { createOrderReader, createProductReader } from "@/lib/assistant/readers";
import { answerTicketMessage, autoReplyTriggers } from "@/lib/assistant/ticket-reply";
import { getDatabase } from "@/lib/db";
import { postToGateway } from "@/lib/gateway";
import { creomsTicketReplyCredential, verifyCreomsCredential } from "@/lib/orders/creoms-credential";
import { createTicketReplyStore } from "@/lib/support/ticket-auto-reply-store";
import { textField } from "@/lib/validators/fields";

export const runtime = "nodejs";

const headers = { "Cache-Control": "no-store" };
const id = z.number().int().positive().max(2_147_483_647);
const body = z.object({
  ticketId: id,
  customerMessageId: id,
  trigger: z.enum(autoReplyTriggers),
  teamBackAt: textField("Team back time", { min: 1, max: 80, pattern: /^[^<>]+$/u, patternMessage: "Team back time cannot contain angle brackets", rejectInvisible: true }).optional(),
}).strict();

/**
 * CREOMS asks for an AI reply to a Customer's latest Ticket Message, because the team is away or Staff switched the
 * Ticket's Auto on. The reply follows the Order assistant's limits (read-only, the Customer's own Orders, no promises),
 * is saved as an `assistant` Message, and is relayed to the Ticket's live room. Retries never answer twice.
 */
export async function POST(request: Request) {
  if (!verifyCreomsCredential(request.headers, new Date(), creomsTicketReplyCredential)) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  }
  const parsed = body.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) return Response.json({ error: "Send a Ticket, its Customer Message and the reason." }, { status: 400, headers });
  const db = getDatabase();
  const result = await answerTicketMessage(parsed.data, {
    store: createTicketReplyStore(db),
    chats: createChatStore(db),
    orders: createOrderReader(db),
    products: createProductReader(db),
    complete: createCompleter(),
    publish: (ticketId, messageId, text) =>
      postToGateway(`/notifications/conversations/${ticketId}/messages`, { id: String(messageId), text }, "AI reply"),
  });
  return Response.json(result, { headers });
}
