import { recordJobRun } from "@/lib/audit/record";
import { createChatStore } from "@/lib/assistant/chat-store";
import { getDatabase } from "@/lib/db";
import { getLimiter, RATE_LIMIT_RETENTION_MS } from "@/lib/rate-limit/limiter";

export const runtime = "nodejs";

/**
 * Daily job: deletes Order assistant chats past the fixed retention unless they are attached to a Ticket, and rate-limit
 * counters no window can read any more.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const now = new Date();
  const deleted = await createChatStore(getDatabase()).deleteExpired(now);
  await recordJobRun({ id: "assistant-chat-retention", name: "Assistant chat retention" }, "assistant_chat.purged", Number(deleted) || 0,
    `Deleted ${deleted} Order assistant chat(s) past the retention period.`);
  // Housekeeping only: old counters are never read again, so there is nothing to audit.
  const rateLimitRowsPruned = await getLimiter().prune(new Date(now.getTime() - RATE_LIMIT_RETENTION_MS)).catch((error) => {
    console.error("Pruning rate-limit counters failed", error);
    return 0;
  });
  return Response.json({ deleted, rateLimitRowsPruned });
}
