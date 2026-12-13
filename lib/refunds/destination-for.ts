import { eq } from "drizzle-orm";

import { customerRefundDestinations, customers, orderReturns, type RefundSource } from "@/lib/db/schema";
import type { RefundDestination } from "@/lib/returns/refund-destination";

import type { Db } from "./store";

export type DestinationSource = "request" | "saved" | "contact-number";
export type ResolvedDestination = RefundDestination & { source: DestinationSource };

/**
 * Where a Manager sends a refund by hand (owner's decision, 2026-12-13), first match wins:
 * 1. the account the Customer gave on this request (a Return's refund details);
 * 2. their saved refund account (given on a cancel request, a refund request, or an earlier Return);
 * 3. their account's contact number, as GCash under their full name.
 * Null only when none of these exists (a Customer without a contact number).
 */
export async function destinationFor(db: Db, input: { customerId: string; source: RefundSource; sourceId: string }): Promise<ResolvedDestination | null> {
  if (input.source === "return" && /^\d+$/.test(input.sourceId)) {
    const [row] = await db.select({ method: orderReturns.refundMethod, accountName: orderReturns.refundAccountName, accountNumber: orderReturns.refundAccountNumber, bankName: orderReturns.refundBankName })
      .from(orderReturns).where(eq(orderReturns.id, Number(input.sourceId)));
    if (row?.method && row.accountName && row.accountNumber) {
      return { method: row.method, accountName: row.accountName, accountNumber: row.accountNumber, bankName: row.method === "bank-transfer" ? row.bankName : null, source: "request" };
    }
  }
  const [saved] = await db.select().from(customerRefundDestinations).where(eq(customerRefundDestinations.customerId, input.customerId));
  if (saved) return { method: saved.method, accountName: saved.accountName, accountNumber: saved.accountNumber, bankName: saved.bankName, source: "saved" };
  const [customer] = await db.select({ fullName: customers.fullName, contactNumber: customers.contactNumber }).from(customers).where(eq(customers.id, input.customerId));
  const number = customer?.contactNumber?.replace(/^\+63/, "0").replace(/[\s-]/g, "");
  if (customer && number && /^09\d{9}$/.test(number)) return { method: "gcash", accountName: customer.fullName, accountNumber: number, bankName: null, source: "contact-number" };
  return null;
}
