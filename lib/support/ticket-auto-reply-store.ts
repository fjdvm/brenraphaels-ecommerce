import { and, asc, count, desc, eq, gte, isNotNull } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { assistantAuthorName, type TicketReplyStore } from "../assistant/ticket-reply";
import { ticketAutoReplies, ticketMessages, tickets } from "../db/schema";

/**
 * The only writes of an AI auto-reply: the reply Message (sender `assistant`) and its record, in one transaction.
 * The unique Customer Message on the record makes a retry a no-op.
 */
export function createTicketReplyStore<R extends PgQueryResultHKT, S extends Record<string, unknown>>(db: PgDatabase<R, S>): TicketReplyStore {
  return {
    async ticket(ticketId) {
      const [row] = await db.select({ id: tickets.id, customerId: tickets.customerId, orderId: tickets.orderId, status: tickets.status })
        .from(tickets).where(eq(tickets.id, ticketId));
      return row;
    },
    async thread(ticketId) {
      return db.select({ id: ticketMessages.id, sender: ticketMessages.sender, body: ticketMessages.body, internal: ticketMessages.internal })
        .from(ticketMessages).where(eq(ticketMessages.ticketId, ticketId)).orderBy(asc(ticketMessages.id));
    },
    async lastAutoReply(ticketId) {
      const [row] = await db.select({ customerMessageId: ticketAutoReplies.customerMessageId, outcome: ticketAutoReplies.outcome })
        .from(ticketAutoReplies).where(eq(ticketAutoReplies.ticketId, ticketId)).orderBy(desc(ticketAutoReplies.id)).limit(1);
      return row;
    },
    async repliesSince(customerId, since) {
      const [row] = await db.select({ total: count() }).from(ticketAutoReplies)
        .where(and(eq(ticketAutoReplies.customerId, customerId), gte(ticketAutoReplies.createdAt, since)));
      return row.total;
    },
    async modelCallsSince(since) {
      const [row] = await db.select({ total: count() }).from(ticketAutoReplies)
        .where(and(isNotNull(ticketAutoReplies.sentToModel), gte(ticketAutoReplies.createdAt, since)));
      return row.total;
    },
    async save(reply) {
      return db.transaction(async (tx) => {
        const [record] = await tx.insert(ticketAutoReplies).values({
          ticketId: reply.ticketId, customerMessageId: reply.customerMessageId, customerId: reply.customerId,
          trigger: reply.trigger, outcome: reply.outcome, reason: reply.reason, sentToModel: reply.sentToModel,
        }).onConflictDoNothing({ target: ticketAutoReplies.customerMessageId }).returning({ id: ticketAutoReplies.id });
        if (!record) return undefined;
        const [message] = await tx.insert(ticketMessages)
          .values({ ticketId: reply.ticketId, sender: "assistant", body: reply.body, authorName: assistantAuthorName })
          .returning({ id: ticketMessages.id });
        await tx.update(ticketAutoReplies).set({ messageId: message.id }).where(eq(ticketAutoReplies.id, record.id));
        return message.id;
      });
    },
  };
}
