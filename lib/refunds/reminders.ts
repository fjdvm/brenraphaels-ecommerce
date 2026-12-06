import { and, eq, sql } from "drizzle-orm";

import { orderRefunds, ticketMessages, tickets } from "@/lib/db/schema";
import { formatPeso } from "@/lib/catalog/currency";
import { processActor, queueAudit } from "@/lib/audit/record";
import { getDatabase } from "@/lib/db";
import { sendOnceAndRecord, type EmailOutcome } from "@/lib/email/outcomes";
import { deliveryFeeKeptOf, refundDestinationLink, sendRefundEmail } from "@/lib/email/refund-emails";
import { createOrderStore } from "@/lib/orders/orders";

import type { Db, Refund } from "./store";

export type ReminderKind = "refund-account-reminder-3d" | "refund-account-reminder-7d";
/** Sends one reminder at most once per refund; "skipped" when it already went. */
export type ReminderSender = (kind: ReminderKind, refund: Refund) => Promise<EmailOutcome | "skipped">;

/** The real sender: claimed and recorded with the Order's email outcomes, so a failed send is retried by the same job. */
export function reminderSender(db = getDatabase()): ReminderSender {
  return async (kind, refund) => {
    const recipient = await createOrderStore(db).customerEmailForOrder(refund.orderId);
    if (!recipient) return "skipped";
    const email = { orderId: refund.orderId, amountInCentavos: refund.amountInCentavos, destinationMethod: refund.destinationMethod, link: refundDestinationLink(refund.id), deliveryFeeKept: deliveryFeeKeptOf(refund) };
    return sendOnceAndRecord(refund.orderId, kind, (stable) => sendRefundEmail(kind, recipient, email, stable), db as never, refund.id);
  };
}

const DAY = 24 * 60 * 60 * 1000;
/** When a refund waiting for the Customer's account is chased (epic-crms#914). The money never expires. */
export const REMINDER_DAYS = { first: 3, second: 7, ticket: 14 } as const;

/** The subject of the Ticket opened at 14 days; also how a later run finds the Ticket it already opened. */
export const accountTicketSubject = (orderId: number) => `Refund for Order #${orderId}: we need your account details`;

const REMINDER_JOB = processActor("customer-notifications", "Customer notifications");

/**
 * Chases every refund still waiting for the Customer's GCash, Maya or bank account: the account email again at 3 days and
 * at 7 days, and an unclaimed Ticket at 14 days so the team reaches out. Days count from when the refund began waiting
 * (`updatedAt`, which nothing else moves while it waits). Each step happens once per refund: the emails are claimed per
 * refund and kind, and the Ticket is found by its subject under a lock. Runs on the existing Customer-notifications job,
 * never on a timer of its own (ADR-0005). Returns how many emails were sent and Tickets opened.
 */
export async function remindWaitingRefunds(db: Db, send: ReminderSender, now = new Date()): Promise<{ reminded: number; tickets: number }> {
  const waiting = await db.select().from(orderRefunds).where(eq(orderRefunds.status, "waiting-destination"));
  let reminded = 0, opened = 0;
  for (const refund of waiting) {
    const days = (now.getTime() - refund.updatedAt.getTime()) / DAY;
    // Only the latest reminder that is due goes, so a refund found late is not sent both at once.
    const kind = days >= REMINDER_DAYS.second ? "refund-account-reminder-7d" : days >= REMINDER_DAYS.first ? "refund-account-reminder-3d" : null;
    if (kind) {
      try {
        if (await send(kind, refund) !== "skipped") reminded += 1;
      } catch (error) {
        console.error(`Refund ${refund.id} reminder could not be sent; the next run tries again`, error);
      }
    }
    if (days >= REMINDER_DAYS.ticket) {
      try {
        if (await openAccountTicket(db, refund)) opened += 1;
      } catch (error) {
        console.error(`The Ticket for refund ${refund.id} could not be opened; the next run tries again`, error);
      }
    }
  }
  return { reminded, tickets: opened };
}

/** Opens the 14-day Ticket once per refund, unclaimed and high priority, with the shop's message to the Customer. */
async function openAccountTicket(db: Db, refund: Refund): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`refund-account-ticket:${refund.id}`}))`);
    const subject = accountTicketSubject(refund.orderId);
    const [existing] = await tx.select({ id: tickets.id }).from(tickets).where(and(eq(tickets.orderId, refund.orderId), eq(tickets.subject, subject)));
    if (existing) return false;
    const [ticket] = await tx.insert(tickets).values({
      customerId: refund.customerId, subject, category: "Payment Issue", orderId: refund.orderId, priority: "high", status: "open",
    }).returning({ id: tickets.id });
    await tx.insert(ticketMessages).values({
      ticketId: ticket.id, sender: "staff",
      body: `Hi! Your ${formatPeso(refund.amountInCentavos)} refund for Order #${refund.orderId} is still waiting because we don't have an account to send it to. Please give your GCash, Maya or bank account from the link in our email, or reply here and we'll help. Your refund doesn't expire.`,
    });
    await queueAudit(tx as never, {
      action: "support_ticket.opened", outcome: "success", actor: REMINDER_JOB,
      target: { type: "ticket", id: String(ticket.id), display_name: `TKT-${ticket.id}` },
      description: `Opened TKT-${ticket.id} because the refund for Order #${refund.orderId} waited 14 days for the Customer's account.`,
      metadata: { orderId: refund.orderId, refundId: refund.id, cause: "refund-account-missing" },
      idempotency_key: `refund:${refund.id}:account-ticket`,
    });
    return true;
  });
}
