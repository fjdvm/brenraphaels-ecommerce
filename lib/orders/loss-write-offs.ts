import { and, eq, inArray, ne } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";

import { failedDeliveries, orderCancellations, orderLines, orderLossWriteOffs, stockReservations } from "../db/schema";
import { ImsRefusal, imsLots, type ImsLots } from "../returns/return-lots";
import { staffAttribution } from "../validators/staff";

/**
 * Company loss in IMS (owner's decision, 2026-12-07): when a cancelled, dispatched Order is refunded and its goods are
 * written off (spoiled or damaged at inspection) or never come back (lost by the courier, kept by the rider, perishable
 * goods past saving), each written-off line opens one Pending Approval Stock Write-Off in IMS. IMS takes the lot from the
 * Order's own reservation, so stock is never counted down twice. A restock opens nothing. If IMS refuses or is down the
 * refund still stands: the line shows the write-off as failed and a Manager retries it from CREOMS.
 */

export const LOSS_REASONS = ["lost-by-courier", "kept-by-rider", "perishable"] as const;
export type LossReason = typeof LOSS_REASONS[number];
export const lossReasonField = z.enum(LOSS_REASONS);

const LOSS_TEXT: Record<LossReason, string> = {
  "lost-by-courier": "Lost by the courier", "kept-by-rider": "Kept by the rider", perishable: "Perishable goods past saving",
};
/** The reason IMS files each line under: Lost / Missing, Spoiled, or Damaged for goods written off at inspection. */
const IMS_REASON: Record<LossReason | "written-off", string> = { "lost-by-courier": "lost", "kept-by-rider": "lost", perishable: "spoiled", "written-off": "damaged" };
const SOURCE_TEXT = { "failed-delivery": "failed delivery", "cancellation-after-dispatch": "cancellation after dispatch" } as const;

export const lossWriteOffRetryInput = z.object({ ...staffAttribution.shape }).strict();

export type LossWriteOffView = {
  orderLineId: number | null; productName: string; quantity: number;
  state: "pending" | "sent" | "failed"; number: string | null; error: string | null;
};

type Tx<T extends PgQueryResultHKT, S extends Record<string, unknown>> = PgDatabase<T, S>;

/**
 * Records one pending write-off per deducted reservation line of a cancellation settled as a write-off. Runs inside the
 * settlement's transaction; the primary key makes a replay a no-op. Returns how many lines it opened.
 */
export async function openLossWriteOffs<T extends PgQueryResultHKT, S extends Record<string, unknown>>(tx: Tx<T, S>, cancellationId: string) {
  const [record] = await tx.select().from(orderCancellations).where(eq(orderCancellations.id, cancellationId));
  if (!record || record.stockOutcome !== "write-off") return 0;
  const [reservation] = await tx.select().from(stockReservations).where(eq(stockReservations.orderId, record.orderId));
  const lines = (reservation?.lines ?? []).filter(line => line.deducted);
  if (!reservation || !lines.length) return 0;
  const [failed] = await tx.select({ id: failedDeliveries.id }).from(failedDeliveries).where(eq(failedDeliveries.orderId, record.orderId)).limit(1);
  const ids = lines.flatMap(line => line.orderLineId === undefined ? [] : [line.orderLineId]);
  const names = new Map((ids.length ? await tx.select().from(orderLines).where(inArray(orderLines.id, ids)) : [])
    .map(line => [line.id, `${line.productName} ${line.sizeLabel}`.trim()]));
  const reason = IMS_REASON[(record.lossReason as LossReason | null) ?? "written-off"];
  const opened = await tx.insert(orderLossWriteOffs).values(lines.map(line => ({
    cancellationId, orderId: record.orderId, lineId: line.lineId, orderLineId: line.orderLineId ?? null,
    productId: line.productId, quantity: line.quantity, productName: (line.orderLineId !== undefined && names.get(line.orderLineId)) || `Product ${line.productId}`,
    source: failed ? "failed-delivery" as const : "cancellation-after-dispatch" as const, reason,
  }))).onConflictDoNothing().returning({ lineId: orderLossWriteOffs.lineId });
  return opened.length;
}

export function createLossWriteOffs<T extends PgQueryResultHKT, S extends Record<string, unknown>>(db: PgDatabase<T, S>, ims: ImsLots = imsLots()) {
  const view = (row: typeof orderLossWriteOffs.$inferSelect): LossWriteOffView => ({
    orderLineId: row.orderLineId, productName: row.productName, quantity: row.quantity,
    state: row.state as LossWriteOffView["state"], number: row.imsNumber, error: row.error,
  });
  const rowsOf = (orderId: number) => db.select().from(orderLossWriteOffs).where(eq(orderLossWriteOffs.orderId, orderId)).orderBy(orderLossWriteOffs.lineId);

  return {
    list: async (orderId: number) => (await rowsOf(orderId)).map(view),

    /**
     * Sends every line of the Order not yet sent: one IMS write-off per line, keyed by the cancellation and the line, so
     * IMS returns the same write-off on a retry or a replay. A refusal or an outage is saved on the line, never thrown.
     */
    async send(orderId: number, requestedByName: string): Promise<LossWriteOffView[]> {
      const [record] = await db.select().from(orderCancellations).where(eq(orderCancellations.orderId, orderId));
      const [reservation] = await db.select({ id: stockReservations.id }).from(stockReservations).where(eq(stockReservations.orderId, orderId));
      const open = await db.select().from(orderLossWriteOffs).where(and(eq(orderLossWriteOffs.orderId, orderId), ne(orderLossWriteOffs.state, "sent")));
      for (const row of open) {
        const save = (state: "pending" | "sent" | "failed", number: string | null, error: string | null) => db.update(orderLossWriteOffs)
          .set({ state, imsNumber: number, error, updatedAt: new Date() })
          .where(and(eq(orderLossWriteOffs.cancellationId, row.cancellationId), eq(orderLossWriteOffs.lineId, row.lineId)));
        if (!reservation) { await save("failed", null, "This Order has no stock reservation to write off."); continue; }
        await save("pending", null, null);
        const why = record?.lossReason ? LOSS_TEXT[record.lossReason as LossReason] : "Written off after inspection";
        try {
          const { number } = await ims.writeOff({
            sourceRef: `company-loss:${row.cancellationId}:${row.lineId}`,
            requestedByName,
            remarks: `Company loss: ${SOURCE_TEXT[row.source as keyof typeof SOURCE_TEXT]}, Order #${orderId}. ${why}; refunded in CREOMS by ${requestedByName}.`.slice(0, 500),
            lines: [{ productId: row.productId, quantity: row.quantity, reason: row.reason, orderLineId: String(row.orderLineId ?? row.lineId),
              shopLine: { orderId: reservation.id, lineId: row.lineId } }],
          });
          await save("sent", number, null);
        } catch (error) {
          await save("failed", null, error instanceof ImsRefusal ? error.message : "IMS could not be reached. Retry the write-off.");
        }
      }
      return (await rowsOf(orderId)).map(view);
    },
  };
}
