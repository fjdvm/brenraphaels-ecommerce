import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import { customerNotifications, customers, orderCancellations, failedDeliveries, orders, stockOutbox, stockReservations } from "../db/schema";
import { staffAttribution } from "../validators/staff";
import { textField } from "../validators/fields";
import { courierBooking, rebookCourierBooking } from "../validators/courier";
import { viewOrderUrl } from "../email/order-pickup-confirmed-email";
import { gatewayShopStock, StockUnavailableError, type ShopStock } from "./stock";
import { isUnreachable, openFailedDeliveryCancellation } from "./lalamove-failure";

const reasonField = (label: string) => textField(label, { min: 1, max: 1000, pattern: /^[^<>\p{Cc}]+$/u, patternMessage: "Enter plain text without markup or control characters", rejectInvisible: true });
export const failedDeliveryInput = z.discriminatedUnion("action", [
  // Every failure but an unreachable Customer is cancelled with a refund (owner's decision, 2026-12-07); an older CREOMS still sends a next step, which is ignored.
  z.object({ action: z.literal("record"), attemptId: z.uuid(), reason: reasonField("Reason"), nextStep: z.enum(["rebook", "request-cancellation"]).optional(), customerMessage: reasonField("Customer message"), ...staffAttribution.shape }).strict(),
  z.object({ action: z.literal("rebook"), attemptId: z.uuid(), courier: rebookCourierBooking, ...staffAttribution.shape }).strict(),
  z.object({ action: z.enum(["restock", "write-off"]), attemptId: z.uuid(), ...staffAttribution.shape }).strict(),
]);
export class FailedDeliveryError extends Error {}

/** The authenticated CREOMS boundary decides Roles/approvals; the storefront owns history and IMS references. */
export function createFailedDeliveries<T extends PgQueryResultHKT, S extends Record<string, unknown>>(db: PgDatabase<T, S>, stock: ShopStock = gatewayShopStock()) {
  async function change(orderId: number, raw: unknown) {
    const input = failedDeliveryInput.parse(raw);
    // Commit the disposition intent BEFORE crossing IMS. A partial restock can only resume restock.
    if (input.action === "restock" || input.action === "write-off") {
      await db.transaction(async tx => {
        const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
        if (!order || order.status !== "dispatched") throw new FailedDeliveryError("Only a dispatched Order can be inspected.");
        const [cancellation] = await tx.select().from(orderCancellations).where(eq(orderCancellations.orderId, orderId));
        if (cancellation?.status === "settling") throw new FailedDeliveryError("Cancellation settlement has started.");
        const [attempt] = await tx.select().from(failedDeliveries).where(and(eq(failedDeliveries.id, input.attemptId), eq(failedDeliveries.orderId, orderId))).for("update");
        if (!attempt || attempt.rebookedAt || attempt.disposition && attempt.disposition !== input.action) throw new FailedDeliveryError("The failed attempt already changed. Refresh the Order.");
        await tx.update(failedDeliveries).set({ disposition: input.action }).where(eq(failedDeliveries.id, attempt.id));
      });
    }
    return db.transaction(async tx => {
      const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
      if (!order || order.status !== "dispatched" || order.fulfillmentMethod !== "delivery") throw new FailedDeliveryError("Only a dispatched Delivery Order can have a failed delivery.");
      const [cancellation] = await tx.select().from(orderCancellations).where(eq(orderCancellations.orderId, orderId));
      if (cancellation?.status === "settling") throw new FailedDeliveryError("Cancellation settlement has started. Refresh the Order.");
      const attempts = await tx.select().from(failedDeliveries).where(eq(failedDeliveries.orderId, orderId)).orderBy(failedDeliveries.createdAt);
      const existing = attempts.find(attempt => attempt.id === input.attemptId);
      const latest = attempts.at(-1);
      async function email(action: string, body: string, button?: { label: string; link: string }) {
        const [customer] = await tx.select().from(customers).where(eq(customers.id, order.customerId));
        await tx.insert(stockOutbox).values({ key: `${action}:${input.attemptId}:email`, kind: "email", payload: {
          to: customer.email, title: `Order #${orderId}: delivery update`, body, ...(button ? { button } : {}),
        } }).onConflictDoNothing();
      }
      if (input.action === "record") {
        // No redelivery (owner's decision, 2026-12-07): every failure but an unreachable Customer is cancelled with a refund. A booking with no rider is not a
        // failed delivery: the goods never left, so Staff replace the courier booking instead. Rebook stays only for older attempts.
        const nextStep = "request-cancellation";
        if (existing) {
          if (existing.reason !== input.reason || existing.customerMessage !== input.customerMessage || existing.staffId !== input.staffId) throw new FailedDeliveryError("That attempt reference was already used.");
        } else {
          if (latest && !latest.rebookedAt) throw new FailedDeliveryError("Handle the previous failed attempt before recording another.");
          await tx.insert(failedDeliveries).values({ id: input.attemptId, orderId, reason: input.reason, nextStep, customerMessage: input.customerMessage, staffId: input.staffId, staffName: input.staffName });
          // Straight to Approvals: the cancellation with refund waits for a Manager, opened with the failure. An unreachable
          // Customer keeps the payment: no cancellation until they ask (owner's decision, 2026-12-07).
          const unreachable = isUnreachable(input.reason);
          if (!unreachable) {
            await openFailedDeliveryCancellation(tx as never, {
              id: randomUUID(), orderId, reason: input.reason, actor: { type: "staff", id: input.staffId, name: input.staffName },
            });
          }
          await email("delivery.failed", `${input.reason}\n\n${input.customerMessage}`, unreachable ? { label: "View Order", link: viewOrderUrl(orderId) } : undefined);
          // The same bell as Lalamove's own report, so the Customer finds Request refund and Raise a ticket on My orders.
          if (unreachable) {
            await tx.insert(customerNotifications).values({
              idempotencyKey: `order.delivery-failed:${input.attemptId}`, orderId, customerId: order.customerId, type: "order.delivery-failed",
              title: `We couldn't deliver Order #${orderId}`, body: input.customerMessage, link: `/profile/orders?order=${orderId}`,
            }).onConflictDoNothing();
          }
        }
      } else {
        if (!existing || latest?.id !== existing.id) throw new FailedDeliveryError("Failed attempt was not found or is no longer current.");
        if (input.action === "rebook") {
          if (existing.disposition || existing.nextStep !== "rebook") throw new FailedDeliveryError("Goods returned to stock or written off cannot be rebooked.");
          if (existing.rebookedAt && (Object.keys(courierBooking.shape) as (keyof typeof input.courier)[]).some(key => (existing.courier?.[key] ?? "") !== (input.courier[key] ?? ""))) throw new FailedDeliveryError("This attempt was already rebooked.");
          if (!existing.rebookedAt) {
            await tx.update(orders).set({ courier: input.courier.name, courierTrackingUrl: input.courier.trackingUrl, riderName: input.courier.riderName ?? null, riderPlate: input.courier.riderPlate ?? null, riderPhone: input.courier.riderPhone ?? null }).where(eq(orders.id, orderId));
            await tx.update(failedDeliveries).set({ rebookedAt: new Date(), courier: input.courier }).where(eq(failedDeliveries.id, existing.id));
            await email("delivery.rebooked", `Staff rebooked your delivery with ${input.courier.name}. Track your delivery: ${input.courier.trackingUrl}`);
          }
        } else if (!existing.disposedAt) {
          const [reservation] = await tx.select().from(stockReservations).where(eq(stockReservations.orderId, orderId)).for("update");
          if (!reservation || !reservation.lines.some(line => line.deducted && !line.released)) throw new FailedDeliveryError("No packed IMS stock is available for this Order. Reconcile its stock first.");
          for (const line of reservation.lines) {
            if (!line.deducted || line.released) continue;
            if (input.action === "restock" && await stock.move("add_back", reservation.id, line) !== "added_back") throw new StockUnavailableError();
          }
          // Packed goods were already deducted. A write-off records the loss; it must never add them back on cancellation.
          await tx.update(stockReservations).set({ lines: reservation.lines.map(line => line.deducted ? { ...line, released: true } : line) }).where(eq(stockReservations.id, reservation.id));
          await tx.update(failedDeliveries).set({ disposedAt: new Date() }).where(eq(failedDeliveries.id, existing.id));
          // Failed deliveries are Staff actions in CREOMS, which records them (failed_delivery.*); one event per fact (#841).
          await email(`delivery.${input.action}`, input.action === "restock"
            ? "Staff returned the goods to stock. This booking will not be sent again. Staff will arrange the next step with a Manager."
            : "The returned goods were approved for write-off. This booking will not be sent again. Staff will arrange the next step with a Manager.");
        }
      }
      return { id: orderId, status: "dispatched", attemptId: input.attemptId, action: input.action };
    });
  }
  return { change };
}
