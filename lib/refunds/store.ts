import { and, desc, eq, gte, lt, sql, type SQL } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { orderRefunds } from "@/lib/db/schema";

import { nextStatus, type RefundEvent } from "./status";

export type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;
export type Refund = typeof orderRefunds.$inferSelect;
export type RefundPatch = Partial<Pick<Refund, "rail" | "xenditId" | "failureReason" | "proofFileId" | "manualReference" | "payoutChannel" | "destinationMethod" | "destinationMasked" | "retryCount" | "amountInCentavos" | "recordedByName">>;

/** What CREOMS sees of a refund. CREOMS mirrors this type. */
export type RefundView = {
  id: string; orderId: number; source: Refund["source"]; sourceId: string; amountInCentavos: number; rail: Refund["rail"]; status: Refund["status"];
  xenditId: string | null; destinationMethod: Refund["destinationMethod"]; destinationMasked: string | null; failureReason: string | null;
  approvedByName: string; createdAt: string; settledAt: string | null;
  /** The full account a Manager sends it to, by hand (2026-12-13). Only CREOMS reads this view. */
  destination: { method: NonNullable<Refund["destinationMethod"]>; accountName: string; accountNumber: string; bankName: string | null; source: Refund["destinationSource"] } | null;
  manualReference: string | null; recordedByName: string | null;
};

export const toRefundView = (r: Refund): RefundView => ({
  id: r.id, orderId: r.orderId, source: r.source, sourceId: r.sourceId, amountInCentavos: r.amountInCentavos, rail: r.rail, status: r.status,
  xenditId: r.xenditId, destinationMethod: r.destinationMethod, destinationMasked: r.destinationMasked, failureReason: r.failureReason,
  approvedByName: r.approvedByName, createdAt: r.createdAt.toISOString(), settledAt: r.settledAt?.toISOString() ?? null,
  destination: r.destinationMethod && r.destinationAccountName && r.destinationAccountNumber
    ? { method: r.destinationMethod, accountName: r.destinationAccountName, accountNumber: r.destinationAccountNumber, bankName: r.destinationBankName, source: r.destinationSource }
    : null,
  manualReference: r.manualReference, recordedByName: r.recordedByName,
});

export function createRefundStore(db: Db) {
  const byId = async (id: string) => (await db.select().from(orderRefunds).where(eq(orderRefunds.id, id)))[0] ?? null;

  return {
    byId,

    async bySource(source: Refund["source"], sourceId: string) {
      return (await db.select().from(orderRefunds).where(and(eq(orderRefunds.source, source), eq(orderRefunds.sourceId, sourceId))))[0] ?? null;
    },

    async byXenditId(xenditId: string) {
      return (await db.select().from(orderRefunds).where(eq(orderRefunds.xenditId, xenditId)))[0] ?? null;
    },

    /** At most one refund per source: a second insert returns the first one, untouched. */
    async insert(row: typeof orderRefunds.$inferInsert): Promise<{ created: boolean; refund: Refund }> {
      const [created] = await db.insert(orderRefunds).values(row).onConflictDoNothing({ target: [orderRefunds.source, orderRefunds.sourceId] }).returning();
      if (created) return { created: true, refund: created };
      const [existing] = await db.select().from(orderRefunds).where(and(eq(orderRefunds.source, row.source), eq(orderRefunds.sourceId, row.sourceId)));
      return { created: false, refund: existing };
    },

    /** Saves details that do not change the status (Xendit's id once it answers). */
    async record(id: string, patch: RefundPatch): Promise<Refund> {
      const [refund] = await db.update(orderRefunds).set({ ...patch, updatedAt: new Date() }).where(eq(orderRefunds.id, id)).returning();
      return refund;
    },

    /** Moves the status when the move is allowed; otherwise leaves the row exactly as it was. */
    async apply(id: string, event: RefundEvent, patch: RefundPatch = {}): Promise<{ changed: boolean; refund: Refund }> {
      return db.transaction(async (tx) => {
        const [current] = await tx.select().from(orderRefunds).where(eq(orderRefunds.id, id)).for("update");
        if (!current) throw new Error(`Refund ${id} not found.`);
        const status = nextStatus(current.status, event);
        if (!status) return { changed: false, refund: current };
        const settled = status === "succeeded" || status === "manual-done";
        const [refund] = await tx.update(orderRefunds)
          .set({ ...patch, status, updatedAt: new Date(), ...(settled ? { settledAt: new Date() } : {}) })
          .where(eq(orderRefunds.id, id)).returning();
        return { changed: true, refund };
      });
    },

    async waitingForCustomer(customerId: string) {
      return db.select().from(orderRefunds)
        .where(and(eq(orderRefunds.customerId, customerId), eq(orderRefunds.status, "waiting-destination")))
        .orderBy(orderRefunds.createdAt);
    },

    /** Money already gone back, or on its way, for an Order. */
    async committedForOrder(orderId: number): Promise<number> {
      const [row] = await db.select({ total: sql<number>`coalesce(sum(${orderRefunds.amountInCentavos}), 0)::int` }).from(orderRefunds)
        .where(and(eq(orderRefunds.orderId, orderId), sql`${orderRefunds.status} <> 'failed'`));
      return Number(row?.total ?? 0);
    },

    async list(range: { from?: Date; to?: Date }) {
      const where: SQL[] = [];
      if (range.from) where.push(gte(orderRefunds.createdAt, range.from));
      if (range.to) where.push(lt(orderRefunds.createdAt, range.to));
      return db.select().from(orderRefunds).where(where.length ? and(...where) : undefined).orderBy(desc(orderRefunds.createdAt));
    },
  };
}

export type RefundStore = ReturnType<typeof createRefundStore>;
