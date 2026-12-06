import { and, asc, inArray, isNull } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { failedDeliveries } from "../db/schema";

/**
 * The Orders among `orderIds` with a failed delivery Staff have not rebooked yet, each with the message Staff
 * wrote for the Customer. Such an Order shows under Failed instead of To receive.
 */
export async function openFailedDeliveries<T extends PgQueryResultHKT, S extends Record<string, unknown>>(
  db: PgDatabase<T, S>,
  orderIds: readonly number[],
): Promise<Map<number, string>> {
  if (orderIds.length === 0) return new Map();
  const rows = await db
    .select({ orderId: failedDeliveries.orderId, customerMessage: failedDeliveries.customerMessage })
    .from(failedDeliveries)
    .where(and(inArray(failedDeliveries.orderId, [...orderIds]), isNull(failedDeliveries.rebookedAt)))
    .orderBy(asc(failedDeliveries.createdAt));
  // The latest open attempt's message wins.
  return new Map(rows.map((row) => [row.orderId, row.customerMessage]));
}
