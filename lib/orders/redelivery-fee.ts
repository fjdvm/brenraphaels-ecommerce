import { randomUUID } from "node:crypto";

import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import type { LalamoveClient } from "@/lib/couriers/lalamove";
import {
  customerNotifications, customers, failedDeliveries, orderCancellations, orderRedeliveryFees, orders, stockOutbox,
} from "@/lib/db/schema";
import type { XenditClient, XenditInvoice } from "@/lib/payments/xendit";

import { formatPeso } from "../catalog/currency";
import { quoteForOrder } from "./lalamove-booking";

type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/** How long the Customer has to pay the redelivery fee before the link expires and a Manager sends a new one. */
export const REDELIVERY_FEE_HOURS = 24;

const PAID = new Set(["PAID", "SETTLED"]);

export class RedeliveryFeeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RedeliveryFeeError";
  }
}

export type RedeliveryFee = {
  id: string;
  orderId: number;
  failedDeliveryId: string;
  amountInCentavos: number;
  invoiceUrl: string;
  status: "waiting" | "paid" | "expired";
  expiresAt: string;
  paidAt: string | null;
  requestedByName: string;
  createdAt: string;
};

function view(row: typeof orderRedeliveryFees.$inferSelect): RedeliveryFee {
  return {
    id: row.id, orderId: row.orderId, failedDeliveryId: row.failedDeliveryId, amountInCentavos: row.amountInCentavos,
    invoiceUrl: row.invoiceUrl, status: row.status as RedeliveryFee["status"], expiresAt: row.expiresAt.toISOString(),
    paidAt: row.paidAt?.toISOString() ?? null, requestedByName: row.requestedByName, createdAt: row.createdAt.toISOString(),
  };
}

/** `redeliver-<orderId>-<n>`: the external id of a redelivery fee invoice; null for any other invoice. */
export function isRedeliveryExternalId(externalId: string): boolean {
  return /^redeliver-\d+-\d+$/.test(externalId);
}

/**
 * A Manager sends the Customer a Xendit pay link for delivering a failed Order again (owner's decision, 2026-12-06): a fresh
 * Lalamove quote for the same pin, payable for 24 hours. Only for an open failed delivery waiting on the Customer, with no
 * cancellation asked for. A waiting link is returned again rather than a second one made. Moves money, so never optimistic.
 * CREOMS decides who may send it (Manager-level) and records the action.
 */
export async function requestRedeliveryFee(
  db: Db, lalamove: LalamoveClient, xendit: XenditClient, orderId: number,
  input: { staffId: string; staffName: string; returnUrl: string; now?: Date },
): Promise<RedeliveryFee & { replayed: boolean }> {
  const now = input.now ?? new Date();
  return db.transaction(async (transaction) => {
    const [order] = await transaction.select().from(orders).where(eq(orders.id, orderId)).for("update");
    if (!order) throw new RedeliveryFeeError("Order was not found.");
    if (order.status !== "dispatched" || order.fulfillmentMethod !== "delivery") throw new RedeliveryFeeError("Only a dispatched Delivery Order with a failed delivery can be delivered again.");
    const [open] = await transaction.select().from(failedDeliveries)
      .where(and(eq(failedDeliveries.orderId, orderId), isNull(failedDeliveries.rebookedAt))).orderBy(desc(failedDeliveries.createdAt)).limit(1);
    if (!open || open.disposition) throw new RedeliveryFeeError("This Order has no failed delivery to send again.");
    const [cancellation] = await transaction.select({ id: orderCancellations.id }).from(orderCancellations).where(eq(orderCancellations.orderId, orderId));
    if (cancellation) throw new RedeliveryFeeError("A cancellation was already asked for. Decide it in Approvals first.");

    const fees = await transaction.select().from(orderRedeliveryFees).where(eq(orderRedeliveryFees.orderId, orderId)).orderBy(desc(orderRedeliveryFees.createdAt));
    const live = fees.find((fee) => fee.failedDeliveryId === open.id && (fee.status === "paid" || (fee.status === "waiting" && fee.expiresAt > now)));
    if (live?.status === "paid") throw new RedeliveryFeeError("The Customer already paid the redelivery fee. Book the rider.");
    if (live) return { ...view(live), replayed: true };
    if (open.nextStep !== "await-customer") throw new RedeliveryFeeError("This failed delivery isn't waiting on the Customer.");

    const { quote } = await quoteForOrder(transaction, lalamove, orderId);
    const [customer] = await transaction.select({ email: customers.email }).from(customers).where(eq(customers.id, order.customerId));
    const externalId = `redeliver-${orderId}-${fees.length + 1}`;
    const invoice = await xendit.createInvoice({
      orderId, attempt: fees.length + 1, externalId, amountInCentavos: quote.priceInCentavos, paymentMethod: order.paymentMethod,
      expiresAt: new Date(now.getTime() + REDELIVERY_FEE_HOURS * 3_600_000), customerEmail: customer?.email ?? undefined,
      returnUrl: input.returnUrl, description: `Bren Raphael's Order #${orderId}: delivery fee to send it again`,
    });
    // A link that expired unpaid is kept as expired, so the new one is the only live one.
    await transaction.update(orderRedeliveryFees).set({ status: "expired", updatedAt: now })
      .where(and(eq(orderRedeliveryFees.failedDeliveryId, open.id), eq(orderRedeliveryFees.status, "waiting")));
    const [row] = await transaction.insert(orderRedeliveryFees).values({
      id: randomUUID(), orderId, failedDeliveryId: open.id, amountInCentavos: invoice.amountInCentavos, xenditInvoiceId: invoice.id,
      externalId, invoiceUrl: invoice.invoiceUrl, expiresAt: invoice.expiresAt, requestedById: input.staffId, requestedByName: input.staffName,
    }).returning();
    const line = `To deliver Order #${orderId} again, please pay the new delivery fee of ${formatPeso(row.amountInCentavos)} within ${REDELIVERY_FEE_HOURS} hours.`;
    if (customer?.email) {
      await transaction.insert(stockOutbox).values({ key: `redelivery-fee:${row.id}:email`, kind: "email", payload: {
        to: customer.email, title: `Order #${orderId}: pay to have it delivered again`,
        body: `${line} Pay here: ${row.invoiceUrl}\n\nWe'll book a new rider as soon as it's paid.`,
      } }).onConflictDoNothing();
    }
    await transaction.insert(customerNotifications).values({
      idempotencyKey: `order.redelivery-fee:${row.id}`, orderId, customerId: order.customerId, type: "order.payment-needed",
      title: `Pay to have Order #${orderId} delivered again`, body: line, link: `/profile/orders?order=${orderId}`,
    }).onConflictDoNothing();
    return { ...view(row), replayed: false };
  });
}

/** The failed delivery's latest redelivery fee, if a Manager sent one. */
export async function currentRedeliveryFee(db: Db, orderId: number): Promise<RedeliveryFee | null> {
  const [open] = await db.select({ id: failedDeliveries.id }).from(failedDeliveries)
    .where(eq(failedDeliveries.orderId, orderId)).orderBy(desc(failedDeliveries.createdAt)).limit(1);
  if (!open) return null;
  const [fee] = await db.select().from(orderRedeliveryFees).where(eq(orderRedeliveryFees.failedDeliveryId, open.id))
    .orderBy(desc(orderRedeliveryFees.createdAt)).limit(1);
  return fee ? view(fee) : null;
}

/** The latest redelivery fee for each of these Orders' open failed deliveries, for the Customer's order list. */
export async function redeliveryFeesFor(db: Db, orderIds: readonly number[]): Promise<Map<number, RedeliveryFee>> {
  if (orderIds.length === 0) return new Map();
  const rows = await db.select({ fee: orderRedeliveryFees }).from(orderRedeliveryFees)
    .innerJoin(failedDeliveries, eq(failedDeliveries.id, orderRedeliveryFees.failedDeliveryId))
    .where(and(inArray(orderRedeliveryFees.orderId, [...orderIds]), isNull(failedDeliveries.rebookedAt)))
    .orderBy(orderRedeliveryFees.createdAt);
  return new Map(rows.map(({ fee }) => [fee.orderId, view(fee)]));
}

export type RedeliveryInvoiceOutcome = { kind: "paid" | "recorded" | "replayed"; orderId: number } | { kind: "ignored"; reason: string };

/**
 * Applies what Xendit says about a redelivery fee invoice, read back from Xendit. Paid clears the failed delivery for a
 * rebook (its next step becomes rebook) once; expired is recorded. Nothing here books a rider: Staff do, in CREOMS.
 */
export async function applyRedeliveryInvoice(db: Db, invoice: XenditInvoice): Promise<RedeliveryInvoiceOutcome> {
  return db.transaction(async (transaction) => {
    const [fee] = await transaction.select().from(orderRedeliveryFees).where(eq(orderRedeliveryFees.xenditInvoiceId, invoice.id)).for("update");
    if (!fee || fee.externalId !== invoice.externalId) return { kind: "ignored", reason: "not one of our redelivery fees" } as const;
    if (fee.status === "paid") return { kind: "replayed", orderId: fee.orderId } as const;
    if (PAID.has(invoice.status)) {
      const paidAt = invoice.paidAt ?? new Date();
      await transaction.update(orderRedeliveryFees).set({ status: "paid", paidAt, updatedAt: new Date() }).where(eq(orderRedeliveryFees.id, fee.id));
      await transaction.update(failedDeliveries).set({ nextStep: "rebook" })
        .where(and(eq(failedDeliveries.id, fee.failedDeliveryId), isNull(failedDeliveries.rebookedAt), isNull(failedDeliveries.disposition)));
      const [order] = await transaction.select({ customerId: orders.customerId }).from(orders).where(eq(orders.id, fee.orderId));
      await transaction.insert(customerNotifications).values({
        idempotencyKey: `order.redelivery-fee-paid:${fee.id}`, orderId: fee.orderId, customerId: order.customerId, type: "order.payment-received",
        title: `We received the delivery fee for Order #${fee.orderId}`, body: "Thank you. We'll book a new rider and email you their details.",
        link: `/profile/orders?order=${fee.orderId}`,
      }).onConflictDoNothing();
      return { kind: "paid", orderId: fee.orderId } as const;
    }
    if (invoice.status === "EXPIRED" && fee.status === "waiting") {
      await transaction.update(orderRedeliveryFees).set({ status: "expired", updatedAt: new Date() }).where(eq(orderRedeliveryFees.id, fee.id));
    }
    return { kind: "recorded", orderId: fee.orderId } as const;
  });
}

/**
 * The latest redelivery fee, with a waiting one first read back from Xendit, so a missed webhook is caught when a person
 * opens the Order. `paid` is true when this read is what found the payment.
 */
export async function refreshRedeliveryFee(db: Db, xendit: XenditClient | null, orderId: number): Promise<{ fee: RedeliveryFee | null; paid: boolean }> {
  const fee = await currentRedeliveryFee(db, orderId);
  if (fee?.status !== "waiting" || !xendit) return { fee, paid: false };
  const [row] = await db.select({ invoiceId: orderRedeliveryFees.xenditInvoiceId }).from(orderRedeliveryFees).where(eq(orderRedeliveryFees.id, fee.id));
  try {
    const outcome = await applyRedeliveryInvoice(db, await xendit.getInvoice(row.invoiceId));
    return { fee: await currentRedeliveryFee(db, orderId), paid: outcome.kind === "paid" };
  } catch (error) {
    console.error("Redelivery fee could not be read back from Xendit; showing the saved one", error);
    return { fee, paid: false };
  }
}
