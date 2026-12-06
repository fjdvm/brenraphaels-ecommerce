import { eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";

import { orders } from "../db/schema";
import { textField } from "../validators/fields";
import { staffAttribution } from "../validators/staff";
import { completedAtOf, isCompleted } from "./completion";

export class RefundWindowError extends Error {}

export const windowExtensionInput = z.object({
  reason: textField("Reason", { min: 1, max: 500, pattern: /^[^<>\p{Cc}]+$/u, patternMessage: "Enter plain text without markup or control characters", rejectInvisible: true }),
  ...staffAttribution.shape,
}).strict();

const day = 24 * 60 * 60 * 1000;

/** A Manager's one 24-hour extension of an Order's Refund window. CREOMS decides who may ask; the storefront keeps the Order. */
export function createRefundWindow<T extends PgQueryResultHKT, S extends Record<string, unknown>>(db: PgDatabase<T, S>) {
  async function extendWindow(orderId: number, raw: unknown): Promise<{ orderId: number; endsAt: Date }> {
    const input = windowExtensionInput.parse(raw);
    return db.transaction(async tx => {
      const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
      if (!order) throw new RefundWindowError("Order not found.");
      if (order.refundWindowExtendedAt) throw new RefundWindowError("The Refund window was already extended once.");
      const completed = completedAtOf(order);
      if (!isCompleted(order.status) || !completed) throw new RefundWindowError("Only a delivered or picked up Order has a Refund window to extend.");
      await tx.update(orders).set({
        refundWindowExtendedAt: new Date(), refundWindowExtensionReason: input.reason,
        refundWindowExtendedById: input.staffId, refundWindowExtendedByName: input.staffName,
      }).where(eq(orders.id, orderId));
      // A Manager's decision in CREOMS, which records it (return.window_extended); one event per fact (#841).
      return { orderId, endsAt: new Date(completed.getTime() + 2 * day) };
    });
  }
  return { extendWindow };
}
