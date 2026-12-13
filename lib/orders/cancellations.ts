import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import { customers, failedDeliveries, orders, orderCancellations, stockReservations, stockOutbox } from "../db/schema";
import { textField } from "../validators/fields";
import { staffAttribution } from "../validators/staff";
import { fileIdField } from "../validators/file-id";
import { gatewayShopStock, StockUnavailableError, type ShopStock } from "./stock";
import { customerActor, orderTarget, queueAudit } from "../audit/record";
import { lossReasonField, openLossWriteOffs } from "./loss-write-offs";
import { ORDER_AGAIN } from "../email/order-cancelled-email";

export const cancellationRequestInput = z.object({ reason: textField("Reason", { min: 1, max: 1000, pattern: /^[^<>\p{Cc}]+$/u, patternMessage: "Enter plain text without markup or control characters", rejectInvisible: true }) }).strict();
export const cancellationSettlementInput = z.object({ action: z.literal("settle"), requestId: z.uuid(), stockOutcome: z.enum(["restock", "write-off"]),
  refundMethod: z.enum(["gcash", "maya", "bank-transfer"]).nullable(), refundProofFileId: fileIdField.nullable(),
  // Goods that never came back: lost by the courier, kept by the rider, or perishable past saving (epic-crms#913). Write-off only.
  lossReason: lossReasonField.nullable().default(null), ...staffAttribution.shape }).strict()
  .refine(input => input.lossReason === null || input.stockOutcome === "write-off", { message: "Only written-off goods can be recorded as never coming back.", path: ["lossReason"] });
export const staffCancellationRequestInput = cancellationRequestInput.extend({ action: z.literal("request"), ...staffAttribution.shape }).strict();
export class CancellationError extends Error {}

/** Only CREOMS's authenticated internal route may settle; Customers can only request their own Orders. */
export function createOrderCancellations<T extends PgQueryResultHKT, S extends Record<string, unknown>>(db: PgDatabase<T, S>, stock: ShopStock = gatewayShopStock()) {
  async function request(orderId: number, raw: unknown, actor: { type: "customer" | "staff"; id: string; name: string }) {
    const input = cancellationRequestInput.parse(raw);
    return db.transaction(async tx => {
      const [order] = await tx.select().from(orders).where(and(eq(orders.id, orderId), actor.type === "customer" ? eq(orders.customerId, actor.id) : undefined)).for("update");
      if (!order || order.status !== "dispatched") throw new CancellationError("Only your dispatched Order can have a cancellation request.");
      const [existing] = await tx.select().from(orderCancellations).where(eq(orderCancellations.orderId, orderId));
      // A Customer never starts one after dispatch: a failed delivery opens its own (owner's decision, 2026-12-07).
      if (!existing && actor.type === "customer") throw new CancellationError("The shop has started preparing your order, so it can't be cancelled here.");
      // A declined request is final for the Customer, but the shop may ask again (controller's ruling, 2026-12-07): a Staff or
      // Manager request reopens the same row for a Manager, with the new reason and requester. The request id is kept, so
      // CREOMS reopens its Approval on the next sync.
      if (existing && actor.type === "staff" && existing.status === "waiting-manager" && existing.approvalStatus === "declined") {
        await tx.update(orderCancellations).set({ approvalStatus: "waiting-manager", declineReason: null, reason: input.reason,
          actorType: actor.type, actorId: actor.id, actorName: actor.name }).where(eq(orderCancellations.id, existing.id));
        return { id: orderId, requestId: existing.id, status: "waiting-manager", reopened: true };
      }
      if (existing) return { id: orderId, requestId: existing.id, status: existing.status === "waiting-manager" ? existing.approvalStatus : existing.status, declineReason: existing.declineReason };
      const id = randomUUID();
      await tx.insert(orderCancellations).values({ id, orderId, reason: input.reason, actorType: actor.type, actorId: actor.id, actorName: actor.name });
      // A Staff request comes from CREOMS, which records it (order.cancellation_requested); one event per fact (#841).
      if (actor.type === "customer") await queueAudit(tx as never, { action: "order.cancel_requested", outcome: "success",
        actor: customerActor({ id: actor.id, fullName: actor.name }), target: orderTarget(orderId),
        description: `${actor.name} asked to cancel Order #${orderId} after dispatch.`, idempotency_key: `cancellation:${id}:requested` });
      return { id: orderId, requestId: id, status: "waiting-manager" };
    });
  }
  async function settle(orderId: number, raw: unknown) {
    const input = cancellationSettlementInput.parse(raw);
    // Persist the immutable intent BEFORE IMS. Partial restocks can never become a write-off on retry.
    await db.transaction(async tx => {
      const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
      const [record] = await tx.select().from(orderCancellations).where(and(eq(orderCancellations.id, input.requestId), eq(orderCancellations.orderId, orderId))).for("update");
      if (!record || !order || !["dispatched", "cancelled"].includes(order.status)) throw new CancellationError("Order or cancellation already changed. Refresh first.");
      const prepaid = ["qrph", "gcash", "maya", "bank-transfer"].includes(order.paymentMethod);
      // Xendit refunds a prepaid Order after settling; a proof is only kept when the money was already sent by hand.
      if (prepaid ? input.refundMethod !== order.paymentMethod : input.refundMethod !== null || input.refundProofFileId !== null) throw new CancellationError("Refund must use the original prepaid method. Cash on Delivery has no refund.");
      if (record.approvalStatus !== "approved") throw new CancellationError("A Manager must approve this cancellation first.");
      if (record.status !== "waiting-manager") {
        if (record.stockOutcome !== input.stockOutcome || record.refundMethod !== input.refundMethod || record.refundProofFileId !== input.refundProofFileId || (record.lossReason ?? null) !== input.lossReason) throw new CancellationError("The cancellation settlement already started with different details.");
        return;
      }
      if (order.status !== "dispatched") throw new CancellationError("Order already changed.");
      const attempts = await tx.select().from(failedDeliveries).where(eq(failedDeliveries.orderId, orderId));
      if (attempts.some(a => a.disposition && a.disposition !== input.stockOutcome)) throw new CancellationError("Stock outcome must match the recorded failed-delivery decision.");
      if (input.lossReason && attempts.some(a => a.disposition)) throw new CancellationError("The goods came back and were inspected, so they cannot be recorded as never coming back.");
      await tx.update(orderCancellations).set({ status: "settling", stockOutcome: input.stockOutcome, lossReason: input.lossReason, refundMethod: input.refundMethod, refundProofFileId: input.refundProofFileId, settledById: input.staffId, settledByName: input.staffName }).where(eq(orderCancellations.id, record.id));
    });
    return db.transaction(async tx => {
      const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
      const [record] = await tx.select().from(orderCancellations).where(eq(orderCancellations.id, input.requestId)).for("update");
      if (record.status !== "cancelled") {
        if (order.status !== "dispatched") throw new CancellationError("Order already changed.");
        const [reservation] = await tx.select().from(stockReservations).where(eq(stockReservations.orderId, orderId)).for("update");
        if (!reservation || !reservation.lines.length || reservation.lines.some(l => !l.deducted && !l.released)) throw new CancellationError("No packed IMS stock is available. Reconcile this Order first.");
        for (const line of reservation.lines) {
          if (!line.released && input.stockOutcome === "restock" && await stock.move("add_back", reservation.id, line) !== "added_back") throw new StockUnavailableError();
        }
        await tx.update(stockReservations).set({ lines: reservation.lines.map(l => ({ ...l, released: true })), state: "released" }).where(eq(stockReservations.id, reservation.id));
        const at = new Date();
        await tx.update(orders).set({ status: "cancelled" }).where(eq(orders.id, orderId));
        await tx.update(orderCancellations).set({ status: "cancelled", settledAt: at }).where(eq(orderCancellations.id, record.id));
        // Written-off goods are a company loss: one IMS write-off per line opens with the cancellation, exactly once.
        if (record.stockOutcome === "write-off") await openLossWriteOffs(tx as never, record.id);
        // Settling is a Manager's action in CREOMS, which records it (order.cancelled_after_dispatch); one event per fact (#841).
        const [customer] = await tx.select().from(customers).where(eq(customers.id, order.customerId));
        await tx.insert(stockOutbox).values({ key: `cancellation:${record.id}:email`, kind: "email", payload: { to: customer.email, title: `Order #${orderId} cancelled`, body: `Your Order was cancelled after dispatch.${record.reason?.trim() ? ` Reason: ${record.reason.trim()}.` : ""} ${input.refundMethod ? `Your payment is being refunded to your ${({ gcash: "GCash", maya: "Maya", "bank-transfer": "bank account" } as Record<string, string>)[input.refundMethod] ?? input.refundMethod}; we'll email you when it has been sent.` : "Cash on Delivery: no payment was collected and no refund is due."} ${ORDER_AGAIN}` } }).onConflictDoNothing();
      }
      return { id: orderId, requestId: record.id, status: "cancelled", stockOutcome: record.stockOutcome, lossReason: record.lossReason ?? null, refundMethod: record.refundMethod, refundProofFileId: record.refundProofFileId };
    });
  }
  async function decide(orderId: number, requestId: string, decision: "approved" | "declined", reason: string, _decidedBy: { id: string; name: string }) {
    return db.transaction(async tx => {
      const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
      const [record] = await tx.select().from(orderCancellations).where(and(eq(orderCancellations.id, requestId), eq(orderCancellations.orderId, orderId))).for("update");
      if (!order || !record) throw new CancellationError("Cancellation request was not found.");
      if (record.approvalStatus !== "waiting-manager" && record.approvalStatus !== decision) throw new CancellationError("The cancellation decision already changed.");
      // Two Managers deciding together: the row lock orders them, and the second is told it repeated the first.
      const replayed = record.approvalStatus === decision;
      await tx.update(orderCancellations).set({ approvalStatus: decision, declineReason: decision === "declined" ? reason : null }).where(eq(orderCancellations.id, requestId));
      // A request Staff started is the shop's own and stays in CREOMS: the Customer never asked, so they hear only
      // "Order #N cancelled" once a Manager settles it. Only a Customer's own request gets an answer, naming no one.
      if (record.actorType === "customer") {
        const [customer] = await tx.select().from(customers).where(eq(customers.id, order.customerId));
        await tx.insert(stockOutbox).values({ key: `cancellation:${requestId}:decision-email`, kind: "email", payload: {
          to: customer.email, title: `Order #${orderId}: cancellation request ${decision}`,
          body: decision === "declined" ? `Your cancellation request was declined: ${reason}. Your Order has not been cancelled.`
            : "Your cancellation request was approved. We'll email you once your Order is cancelled and any refund is on its way.",
        } }).onConflictDoNothing();
      }
      return { id: orderId, requestId, status: decision, replayed, dispatched: order.status === "dispatched" };
    });
  }
  return { request, settle, decide };
}
