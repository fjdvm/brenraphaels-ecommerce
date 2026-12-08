import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";

import { customerNotifications, orders, orderReturns, orderReturnHistory, orderReturnItems } from "../db/schema";
import { returnNoticeContent } from "./return-notices";
import { checkRefund } from "./refund-rules";
import { checkRefundRecord, refundPaidMethods } from "./refund-record";
import { multilineTextField } from "../validators/fields";
import { fileIdField } from "../validators/file-id";
import { staffAttribution, staffReasonField, transferReferenceField } from "../validators/staff";

/** `system` is the automatic Lot check, which may only reject a Return still waiting (owner's decision, 2026-12-08). */
export type ReturnActor = { type: "staff" | "customer" | "system"; id: string; name: string };

const actorSchema = z.object({
  type: z.enum(["staff", "customer", "system"]),
  id: staffAttribution.shape.staffId,
  name: staffAttribution.shape.staffName,
}).strict();
/** Reopen for review: the note a Manager gives when sending a Return the Lot check rejected back to Pending Review. */
export const reopenNoteField = multilineTextField("Note", {
  max: 1000, pattern: /^[^<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/u,
  patternMessage: "Note cannot contain angle brackets or control characters",
});
const reopenDecisionSchema = z.object({ status: z.literal("requested"), reopenNote: reopenNoteField }).strict();

export const returnDecisionSchema = z.discriminatedUnion("status", [z.object({
  status: z.literal("approved"),
  /** Returns are refund-only (owner's decision, 2026-12-06); `replacement` is refused. */
  finalResolution: z.literal("refund", { error: "Returns are refunded only; a Customer who wants a new item places a new Order." }).optional(),
  goodsRequired: z.boolean().default(false),
}).strict(),
  z.object({ status: z.literal("goods received") }).strict(),
  z.object({
    status: z.literal("refunded"), refundProofFileId: fileIdField,
    /** A Manager's reason for also refunding the Delivery fee; absent means items only. The amount is always the Order's own fee. */
    deliveryFeeReason: staffReasonField("Delivery fee reason").optional(),
    /** What Staff recorded (epic-crms#613): all four are required, so a refund never exists without them. */
    refundAmountInCentavos: z.number().int().min(0).max(2_000_000_000),
    refundPaidMethod: z.enum(refundPaidMethods),
    refundedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date the refund was sent."),
    refundReference: transferReferenceField({ min: 4, max: 100 }),
  }).strict(),
  z.object({ status: z.literal("declined"), declineReason: multilineTextField("Decline reason", {
    max: 2000, pattern: /^[^<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/u,
    patternMessage: "Decline reason cannot contain angle brackets or control characters",
  }) }).strict(),
  z.object({ status: z.literal("cancelled") }).strict(),
  /**
   * Reopen for review: a Manager sends a Return the Lot check rejected back to Pending Review, with a note saying why
   * (owner's request, 2026-12-08). Only a Lot-check rejection reopens; a person's rejection stays final.
   */
  reopenDecisionSchema,
]);

/** The Lot check's own id in the history, so a reopen can tell its rejection from a person's. */
export const LOT_CHECK_ACTOR_ID = "lot-check";

export class ReturnTransitionError extends Error {}

export function formatReturnNumber(id: number) {
  return `RMA-${id}`;
}

/** Internal persistence boundary. Callers authenticate Staff or resolve the Customer session first. */
export function createReturnStore<
  TQueryResult extends PgQueryResultHKT,
  TSchema extends Record<string, unknown>,
>(db: PgDatabase<TQueryResult, TSchema>, deps: { now?: () => Date } = {}) {
  async function transition(id: number, actorInput: ReturnActor, input: unknown) {
    const actor = actorSchema.parse(actorInput);
    const decision = returnDecisionSchema.parse(input);
    return db.transaction(async (tx) => {
      // Serialize competing decisions before checking status or recording history.
      const [current] = await tx.select().from(orderReturns).where(eq(orderReturns.id, id)).for("update");
      if (!current) throw new ReturnTransitionError("Return not found.");
      const [order] = await tx.select().from(orders).where(eq(orders.id, current.orderId)).for("update");
      if (actor.type === "customer" && actor.id !== order.customerId) throw new ReturnTransitionError("Return not found.");
      let lotCheckRejected = false;
      if (decision.status === "requested" && current.status === "declined") {
        const [lastDecline] = await tx.select({ actorType: orderReturnHistory.actorType, actorId: orderReturnHistory.actorId })
          .from(orderReturnHistory).where(and(eq(orderReturnHistory.returnId, id), eq(orderReturnHistory.status, "declined")))
          .orderBy(desc(orderReturnHistory.occurredAt), desc(orderReturnHistory.id)).limit(1);
        lotCheckRejected = lastDecline?.actorType === "system" && lastDecline.actorId === LOT_CHECK_ACTOR_ID;
        if (actor.type === "staff" && !lotCheckRejected) throw new ReturnTransitionError("Only a Return the Lot check rejected can be reopened.");
      }
      const allowed = (actor.type === "customer" && decision.status === "cancelled" && current.status === "requested") ||
        (actor.type === "system" && decision.status === "declined" && current.status === "requested") ||
        (actor.type === "staff" && decision.status === "requested" && current.status === "declined" && lotCheckRejected) || (actor.type === "staff" && (
        ((decision.status === "approved" || decision.status === "declined") && current.status === "requested") ||
        (decision.status === "goods received" && current.status === "approved" && current.goodsRequired === true) ||
        (decision.status === "refunded" &&
          ((current.status === "approved" && current.goodsRequired === false) || current.status === "goods received") &&
          current.finalResolution === "refund")
      ));
      if (!allowed) {
        throw new ReturnTransitionError("Return already changed or this move is not allowed.");
      }
      let deliveryFee = 0;
      if (decision.status === "refunded") {
        const others = await tx.select({ amount: orderReturns.amountInCentavos, fee: orderReturns.refundDeliveryFeeInCentavos })
          .from(orderReturns).where(and(eq(orderReturns.orderId, current.orderId), ne(orderReturns.id, id), inArray(orderReturns.status, ["refunded"])));
        const checked = checkRefund({ order, reason: current.reason, itemsInCentavos: current.amountInCentavos,
          prior: others.map((other) => ({ itemsInCentavos: other.amount, deliveryFeeInCentavos: other.fee ?? 0 })),
          deliveryFeeReason: decision.deliveryFeeReason });
        if (!checked.ok) throw new ReturnTransitionError(checked.error);
        deliveryFee = checked.deliveryFeeInCentavos;
      }
      const at = (deps.now ?? (() => new Date()))();
      if (decision.status === "refunded") {
        // Items only, as CREOMS reads it: a Return recorded before the items-only rule may carry the Delivery fee inside its amount.
        const [lines] = await tx.select({ gross: sql<string>`coalesce(sum(${orderReturnItems.quantity}::bigint * ${orderReturnItems.priceInCentavos}), 0)::text` })
          .from(orderReturnItems).where(eq(orderReturnItems.returnId, id));
        const items = Number(lines.gross) > 0 ? Math.min(current.amountInCentavos, Number(lines.gross)) : current.amountInCentavos;
        const recorded = checkRefundRecord({ amountInCentavos: decision.refundAmountInCentavos, method: decision.refundPaidMethod, refundedOn: decision.refundedOn,
          expectedInCentavos: items + deliveryFee, destinationMethod: current.refundMethod, requestedAt: current.requestedAt, now: at });
        if (!recorded.ok) throw new ReturnTransitionError(recorded.error);
      }
      const [updated] = await tx.update(orderReturns).set({ status: decision.status,
        ...(decision.status === "approved" ? {
          // An old Return may prefer a replacement; it is refunded all the same.
          finalResolution: "refund" as const, goodsRequired: decision.goodsRequired,
        } : {}),
        ...(decision.status === "refunded" ? { refundedAt: at, refundProofFileId: decision.refundProofFileId,
          refundAmountInCentavos: decision.refundAmountInCentavos, refundPaidMethod: decision.refundPaidMethod, refundPaidOn: decision.refundedOn, refundReference: decision.refundReference,
          ...(deliveryFee > 0 ? { refundDeliveryFeeInCentavos: deliveryFee, refundDeliveryFeeReason: decision.deliveryFeeReason } : {}) } : {}),
        ...(decision.status === "declined" ? { declineReason: decision.declineReason } : {}),
        ...(decision.status === "requested" ? { declineReason: null } : {}),
      }).where(eq(orderReturns.id, id)).returning();
      const reopened = decision.status === "requested";
      const [history] = await tx.insert(orderReturnHistory).values({ returnId: id, status: updated.status, actorType: actor.type,
        actorId: actor.id, actorName: actor.name, occurredAt: at,
        note: decision.status === "declined" ? decision.declineReason : decision.status === "requested" ? decision.reopenNote : null })
        .returning({ id: orderReturnHistory.id });
      const content = returnNoticeContent({ ...updated, reopened }, "");
      // A reopen is its own notice; the first Requested notice already used `return.requested:<id>`.
      const kind = reopened ? "reopened" : updated.status.replace(" ", "-");
      if (content) await tx.insert(customerNotifications).values({
        idempotencyKey: reopened ? `return.reopened:${id}:${history.id}` : `return.${kind}:${id}`,
        orderId: updated.orderId, customerId: order.customerId,
        type: `return.${kind}`,
        title: content.title, body: content.body, link: content.button.link,
      }).onConflictDoNothing();
      return { ...updated, reopened, number: formatReturnNumber(id), customerId: order.customerId, actedBy: { ...actor, at } };
    });
  }
  return { transition };
}
