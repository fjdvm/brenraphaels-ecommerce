import { eq } from "drizzle-orm";

import { customerNotifications, orderReturnHistory, orderReturns, orders } from "@/lib/db/schema";
import { returnNoticeContent } from "@/lib/returns/return-notices";

import type { Db, Refund } from "./store";

const manilaDate = (at: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(at);

/**
 * A Return's refund reached the Customer (a Manager marked it Refunded after sending it by hand, or, for an older one, Xendit confirmed it): the Return
 * becomes Refunded with what was sent. Only a Return still waiting for its refund moves; anything else is left alone.
 */
export async function completeReturnRefund(db: Db, refund: Refund) {
  if (refund.source !== "return") return;
  const returnId = Number(refund.sourceId);
  if (!Number.isSafeInteger(returnId)) return;
  await db.transaction(async (tx) => {
    const [current] = await tx.select().from(orderReturns).where(eq(orderReturns.id, returnId)).for("update");
    if (!current || current.finalResolution !== "refund" || !["approved", "goods received"].includes(current.status)) return;
    const at = refund.settledAt ?? new Date();
    const method = refund.destinationMethod ?? current.refundMethod ?? null;
    const [updated] = await tx.update(orderReturns).set({
      status: "refunded", refundedAt: at, refundAmountInCentavos: refund.amountInCentavos, refundPaidMethod: method,
      refundPaidOn: manilaDate(at), refundReference: refund.manualReference ?? refund.xenditId ?? refund.id,
      ...(refund.proofFileId ? { refundProofFileId: refund.proofFileId } : {}),
    }).where(eq(orderReturns.id, returnId)).returning();
    await tx.insert(orderReturnHistory).values({ returnId, status: "refunded", actorType: "staff", actorId: refund.rail === "manual" ? "manual" : "xendit", actorName: refund.recordedByName ?? refund.approvedByName, occurredAt: at });
    const [order] = await tx.select({ customerId: orders.customerId }).from(orders).where(eq(orders.id, updated.orderId));
    const content = returnNoticeContent(updated, "");
    if (content && order) await tx.insert(customerNotifications).values({
      idempotencyKey: `return.refunded:${returnId}`, orderId: updated.orderId, customerId: order.customerId,
      type: "return.refunded", title: content.title, body: content.body, link: content.button.link,
    }).onConflictDoNothing();
  });
}
