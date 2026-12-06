import { eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { orderRedeliveryFees } from "@/lib/db/schema";
import type { XenditInvoice } from "@/lib/payments/xendit";

type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

const PAID = new Set(["PAID", "SETTLED"]);

/** `redeliver-<orderId>-<n>`: the external id of an old redelivery fee invoice (2026-12-06 to 2026-12-07). */
export function isRedeliveryExternalId(externalId: string): boolean {
  return /^redeliver-\d+-\d+$/.test(externalId);
}

export type OldRedeliveryOutcome = { kind: "needs-manager-review" | "recorded" | "replayed"; orderId: number } | { kind: "ignored"; reason: string };

/**
 * What Xendit says about an old redelivery fee invoice. Redelivery is retired (owner's decision, 2026-12-07), so a payment
 * that still arrives is marked paid and flagged for a Manager to review and refund, the same as a payment after
 * cancellation; it never books a rider or changes the failed delivery. An expired link is recorded. Applied once.
 */
export async function applyOldRedeliveryInvoice(db: Db, invoice: XenditInvoice): Promise<OldRedeliveryOutcome> {
  return db.transaction(async (transaction) => {
    const [fee] = await transaction.select().from(orderRedeliveryFees).where(eq(orderRedeliveryFees.xenditInvoiceId, invoice.id)).for("update");
    if (!fee || fee.externalId !== invoice.externalId) return { kind: "ignored", reason: "not one of our redelivery fees" } as const;
    if (fee.status === "paid") return { kind: "replayed", orderId: fee.orderId } as const;
    if (PAID.has(invoice.status)) {
      await transaction.update(orderRedeliveryFees).set({ status: "paid", paidAt: invoice.paidAt ?? new Date(), needsManagerReview: true, updatedAt: new Date() })
        .where(eq(orderRedeliveryFees.id, fee.id));
      return { kind: "needs-manager-review", orderId: fee.orderId } as const;
    }
    if (invoice.status === "EXPIRED" && fee.status === "waiting") {
      await transaction.update(orderRedeliveryFees).set({ status: "expired", updatedAt: new Date() }).where(eq(orderRedeliveryFees.id, fee.id));
    }
    return { kind: "recorded", orderId: fee.orderId } as const;
  });
}
