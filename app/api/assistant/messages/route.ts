import { answerOrderQuestion, rejectedReply } from "@/lib/assistant/answer";
import { createChatStore } from "@/lib/assistant/chat-store";
import { createCompleter } from "@/lib/assistant/model";
import { failureReply } from "@/lib/assistant/panel";
import { assistantMinute } from "@/lib/assistant/rate-limit";
import { createOrderReader, createProductReader } from "@/lib/assistant/readers";
import { assistantMessageRequest, rejectionReasonFor } from "@/lib/assistant/schemas";
import { currentVisitor } from "@/lib/customer/current-visitor";
import { getDatabase } from "@/lib/db";
import { readJsonBody } from "@/lib/http/json-body";
import { isSameOrigin } from "@/lib/security/same-origin";

export const runtime = "nodejs";

/** A signed-in Customer asks the Order assistant one question; it reads their own Orders and never changes anything. */
export async function POST(request: Request) {
  const visitor = await currentVisitor();
  if (visitor.state !== "customer") return Response.json({ error: "Sign in to use the assistant." }, { status: 401 });
  if (!isSameOrigin(request)) return Response.json({ error: "Request origin is not allowed." }, { status: 403 });
  const body = await readJsonBody(request, assistantMessageRequest);
  if (!body.ok) {
    // A message the Customer has to fix is answered in the chat, in their language; nothing is stored.
    const issue = body.error?.issues.find((entry) => entry.path[0] === "message");
    if (!issue) return body.response;
    const raw = (body.raw as { message?: unknown } | null)?.message;
    return Response.json(rejectedReply(rejectionReasonFor(issue), typeof raw === "string" ? raw : ""), { status: 422 });
  }
  const db = getDatabase();
  try {
    const reply = await answerOrderQuestion(
      { customerId: visitor.customer.userId, ...body.data },
      { orders: createOrderReader(db), products: createProductReader(db), chats: createChatStore(db), complete: createCompleter(), aiMinute: assistantMinute(visitor.customer.userId) },
    );
    return Response.json(reply);
  } catch (error) {
    // The Customer still gets a reply they can act on: the fallback with the Ticket button.
    console.error("Order assistant failed", error);
    return Response.json(failureReply(), { status: 500 });
  }
}
