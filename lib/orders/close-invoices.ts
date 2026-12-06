import { and, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { orderXenditInvoices } from "@/lib/db/schema";
import type { XenditClient } from "@/lib/payments/xendit";

type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/**
 * Closes every still-open Xendit invoice of an Order the Customer cancelled in To pay (epic-crms#914), so its payment page
 * stops taking money. Runs after the cancel is saved and never undoes it: if Xendit is down or refuses, the invoice stays
 * open until its own deadline, and a payment that still lands goes to Manager review (`applyXenditInvoice`). Returns the
 * ids Xendit closed.
 */
export async function closeOpenInvoices(db: Db, xendit: XenditClient | null, orderId: number): Promise<string[]> {
  if (!xendit) return [];
  const open = await db.select({ id: orderXenditInvoices.id }).from(orderXenditInvoices)
    .where(and(eq(orderXenditInvoices.orderId, orderId), eq(orderXenditInvoices.status, "PENDING")));
  const closed: string[] = [];
  for (const invoice of open) {
    try {
      const answer = await xendit.expireInvoice(invoice.id);
      // Only an invoice still pending here is marked; a payment the webhook already recorded is never overwritten.
      await db.update(orderXenditInvoices).set({ status: answer.status, updatedAt: new Date() })
        .where(and(eq(orderXenditInvoices.id, invoice.id), eq(orderXenditInvoices.status, "PENDING")));
      closed.push(invoice.id);
    } catch (error) {
      console.error(`Xendit invoice ${invoice.id} of cancelled Order #${orderId} could not be closed; a late payment goes to Manager review`, error);
    }
  }
  return closed;
}
