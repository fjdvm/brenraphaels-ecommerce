import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import { customers, failedDeliveries, orders, orderCancellations, orderRedeliveryFees, stockReservations, stockOutbox } from "../db/schema";
import { textField } from "../validators/fields";
import { staffAttribution } from "../validators/staff";
import { fileIdField } from "../validators/file-id";
import { gatewayShopStock, StockUnavailableError, type ShopStock } from "./stock";
import { customerActor, orderTarget, queueAudit } from "../audit/record";
import { CUSTOMER_FAULT_REASONS } from "../refunds/cancellation-refund";

export const cancellationRequestInput = z.object({ reason: textField("Reason", { min: 1, max: 1000, pattern: /^[^<>\p{Cc}]+$/u, patternMessage: "Enter plain text without markup or control characters", rejectInvisible: true }) }).strict();
export const cancellationSettlementInput = z.object({ action: z.literal("settle"), requestId: z.uuid(), stockOutcome: z.enum(["restock", "write-off"]),
  refundMethod: z.enum(["gcash", "maya", "bank-transfer"]).nullable(), refundProofFileId: fileIdField.nullable(), ...staffAttribution.shape }).strict();
export const staffCancellationRequestInput = cancellationRequestInput.extend({ action: z.literal("request"), ...staffAttribution.shape }).strict();
export class CancellationError extends Error {}

/** True when the Order's open failed delivery is one the Customer caused, so they may ask for a refund themselves. */
async function customerMayRequest(tx: Pick<PgDatabase<PgQueryResultHKT, Record<string, unknown>>, "select">, orderId: number): Promise<boolean> {
  // Once a redelivery fee is sent or paid, the Customer chose a redelivery; they message the shop to change their mind.
  const fees = await tx.select({ id: orderRedeliveryFees.id }).from(orderRedeliveryFees)
    .where(and(eq(orderRedeliveryFees.orderId, orderId), inArray(orderRedeliveryFees.status, ["waiting", "paid"])));
  if (fees.length) return false;
  const [open] = await tx.select({ reason: failedDeliveries.reason, nextStep: failedDeliveries.nextStep }).from(failedDeliveries)
    .where(and(eq(failedDeliveries.orderId, orderId), isNull(failedDeliveries.rebookedAt))).orderBy(desc(failedDeliveries.createdAt)).limit(1);
  return Boolean(open && open.nextStep === "await-customer" && CUSTOMER_FAULT_REASONS.includes(open.reason));
}

/** Only CREOMS's authenticated internal route may settle; Customers can only request their own Orders. */
export function createOrderCancellations<T extends PgQueryResultHKT, S extends Record<string, unknown>>(db: PgDatabase<T, S>, stock: ShopStock = gatewayShopStock()) {
  async function request(orderId: number, raw: unknown, actor: { type: "customer" | "staff"; id: string; name: string }) {
    const input = cancellationRequestInput.parse(raw);
    return db.transaction(async tx => {
      const [order] = await tx.select().from(orders).where(and(eq(orders.id, orderId), actor.type === "customer" ? eq(orders.customerId, actor.id) : undefined)).for("update");
      if (!order || order.status !== "dispatched") throw new CancellationError("Only your dispatched Order can have a cancellation request.");
      const [existing] = await tx.select().from(orderCancellations).where(eq(orderCancellations.orderId, orderId));
      // A Customer may ask only after a failed delivery they caused, such as Lalamove's recipient unreachable (owner's
      // decision, 2026-12-06): a Manager decides, and the delivery fee is kept.
      if (!existing && actor.type === "customer" && !await customerMayRequest(tx, orderId)) throw new CancellationError("The shop has started preparing your order, so it can't be cancelled here.");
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
      const prepaid = ["gcash", "maya", "bank-transfer"].includes(order.paymentMethod);
      // Xendit refunds a prepaid Order after settling; a proof is only kept when the money was already sent by hand.
      if (prepaid ? input.refundMethod !== order.paymentMethod : input.refundMethod !== null || input.refundProofFileId !== null) throw new CancellationError("Refund must use the original prepaid method. Cash on Delivery has no refund.");
      if (record.approvalStatus !== "approved") throw new CancellationError("A Manager must approve this cancellation first.");
      if (record.status !== "waiting-manager") {
        if (record.stockOutcome !== input.stockOutcome || record.refundMethod !== input.refundMethod || record.refundProofFileId !== input.refundProofFileId) throw new CancellationError("The cancellation settlement already started with different details.");
        return;
      }
      if (order.status !== "dispatched") throw new CancellationError("Order already changed.");
      const attempts = await tx.select().from(failedDeliveries).where(eq(failedDeliveries.orderId, orderId));
      if (attempts.some(a => a.disposition && a.disposition !== input.stockOutcome)) throw new CancellationError("Stock outcome must match the recorded failed-delivery decision.");
      await tx.update(orderCancellations).set({ status: "settling", stockOutcome: input.stockOutcome, refundMethod: input.refundMethod, refundProofFileId: input.refundProofFileId, settledById: input.staffId, settledByName: input.staffName }).where(eq(orderCancellations.id, record.id));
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
        // Settling is a Manager's action in CREOMS, which records it (order.cancelled_after_dispatch); one event per fact (#841).
        const [customer] = await tx.select().from(customers).where(eq(customers.id, order.customerId));
        await tx.insert(stockOutbox).values({ key: `cancellation:${record.id}:email`, kind: "email", payload: { to: customer.email, title: `Order #${orderId} cancelled`, body: `Your Order was cancelled after dispatch. ${input.refundMethod ? `Your payment is being refunded to your ${({ gcash: "GCash", maya: "Maya", "bank-transfer": "bank account" } as Record<string, string>)[input.refundMethod] ?? input.refundMethod}; we'll email you when it has been sent.` : "Cash on Delivery: no payment was collected and no refund is due."}` } }).onConflictDoNothing();
      }
      return { id: orderId, requestId: record.id, status: "cancelled", stockOutcome: record.stockOutcome, refundMethod: record.refundMethod, refundProofFileId: record.refundProofFileId };
    });
  }
  async function decide(orderId: number, requestId: string, decision: "approved" | "declined", reason: string, _decidedBy: { id: string; name: string }) {
    return db.transaction(async tx => {
      const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
      const [record] = await tx.select().from(orderCancellations).where(and(eq(orderCancellations.id, requestId), eq(orderCancellations.orderId, orderId))).for("update");
      if (!order || !record) throw new CancellationError("Cancellation request was not found.");
      if (record.approvalStatus !== "waiting-manager" && record.approvalStatus !== decision) throw new CancellationError("The cancellation decision already changed.");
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
      return { id: orderId, requestId, status: decision };
    });
  }
  return { request, settle, decide };
}
