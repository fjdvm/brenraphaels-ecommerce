import { and, desc, eq, inArray } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { orderRefunds } from "../db/schema";

/** What the Customer sees about the refund of their cancelled Order (owner's request, 2026-12-13). */
export type CancellationRefundStatus = {
  state: "pending" | "refunded" | "delayed"; amountInCentavos: number;
  /** Once a Manager marked it Refunded by hand (2026-12-13): their transfer's reference number, and whether its screenshot can be opened. */
  refundId?: string; reference?: string | null; hasProof?: boolean;
};

const stateOf = (status: string): CancellationRefundStatus["state"] =>
  status === "succeeded" || status === "manual-done" ? "refunded" : status === "failed" ? "delayed" : "pending";

/** The latest cancellation refund per Order for one Customer; Orders with none are absent. A Return's refund is shown with the Return. */
export async function listCustomerCancellationRefunds<T extends PgQueryResultHKT, S extends Record<string, unknown>>(
  db: PgDatabase<T, S>, customerId: string,
): Promise<Map<number, CancellationRefundStatus>> {
  const rows = await db.select({ id: orderRefunds.id, orderId: orderRefunds.orderId, status: orderRefunds.status, amount: orderRefunds.amountInCentavos,
    reference: orderRefunds.manualReference, proofFileId: orderRefunds.proofFileId })
    .from(orderRefunds)
    .where(and(eq(orderRefunds.customerId, customerId), inArray(orderRefunds.source, ["cancellation", "dispatched-cancellation"])))
    .orderBy(desc(orderRefunds.createdAt));
  const latest = new Map<number, CancellationRefundStatus>();
  for (const row of rows) {
    if (latest.has(row.orderId)) continue;
    const state = stateOf(row.status);
    latest.set(row.orderId, { state, amountInCentavos: row.amount, refundId: row.id,
      ...(state === "refunded" ? { reference: row.reference, hasProof: Boolean(row.proofFileId) } : {}) });
  }
  return latest;
}
