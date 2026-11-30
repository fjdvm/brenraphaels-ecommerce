import { and, eq, isNull } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { orders } from "@/lib/db/schema";

type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

export class CodCollectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CodCollectionError";
  }
}

/**
 * Staff record the cash a rider handed over for a Cash on Delivery Order that Lalamove already marked delivered. Staff who
 * mark an Order delivered themselves record the cash with that move instead. It must equal the Order total, and is saved
 * once: a repeat with the same amount is a replay, never a second record.
 */
export async function recordCodCollection(
  db: Db, orderId: number, input: { amountInCentavos: number; staffId: string; staffName: string },
): Promise<{ replayed: boolean }> {
  return db.transaction(async (transaction) => {
    const [order] = await transaction.select().from(orders).where(eq(orders.id, orderId)).for("update");
    if (!order) throw new CodCollectionError("Order was not found.");
    if (order.paymentMethod !== "cash-on-delivery") throw new CodCollectionError("Only a Cash on Delivery Order has cash to record.");
    if (!["delivered", "received"].includes(order.status)) throw new CodCollectionError("Record the cash once the Order is delivered.");
    const total = order.subtotalInCentavos - (order.approvedDiscountInCentavos ?? 0) + (order.deliveryFeeInCentavos ?? 0);
    if (input.amountInCentavos !== total) throw new CodCollectionError("The collected amount must equal the Order total. Refresh the Order before trying again.");
    if (order.codCollectedAt) return { replayed: true };
    await transaction.update(orders).set({
      codCollectedAmountInCentavos: input.amountInCentavos, codCollectedAt: new Date(),
      codCollectedById: input.staffId, codCollectedByName: input.staffName,
    }).where(and(eq(orders.id, orderId), isNull(orders.codCollectedAt)));
    return { replayed: false };
  });
}
