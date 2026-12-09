import { eq } from "drizzle-orm";
import { z } from "zod";

import { getDatabase } from "@/lib/db";
import { orders } from "@/lib/db/schema";
import { refundCancelledOrder } from "@/lib/refunds/cancellation-refund";
import { RefundRefused } from "@/lib/refunds/issue-refund";
import { liveRefundDeps, NO_STORE, refundResponse, refusalResponse, refuseUnlessCreoms } from "@/lib/refunds/internal-http";
import { staffPersonNameField } from "@/lib/validators/staff";
import { signalStaffOnSuccess } from "@/lib/orders/staff-signal-route";

export const runtime = "nodejs";
export const maxDuration = 30;

const input = z.object({ approvedByName: staffPersonNameField("Approved by") }).strict();

/**
 * Starts the refund of a paid Order that was cancelled when its refund could not start then. Calling it again returns
 * the same refund, so it never refunds twice.
 */
async function post(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const refused = refuseUnlessCreoms(request);
  if (refused) return refused;
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Name who approved the refund." }, { status: 400, headers: NO_STORE });
  const orderId = Number((await params).id);
  if (!Number.isSafeInteger(orderId) || orderId < 1) return Response.json({ error: "Invalid Order id." }, { status: 400, headers: NO_STORE });
  try {
    const [order] = await getDatabase().select({ status: orders.status, paidAt: orders.paidAt }).from(orders).where(eq(orders.id, orderId));
    if (!order) throw new RefundRefused("Order not found.", 404);
    if (order.status !== "cancelled" || !order.paidAt) throw new RefundRefused("Only a paid Order that was cancelled is refunded here.");
    const refund = await refundCancelledOrder(liveRefundDeps(), { orderId, approvedByName: parsed.data.approvedByName });
    if (!refund) throw new RefundRefused("Nothing is left to refund on this Order.");
    return refundResponse(refund);
  } catch (error) {
    return refusalResponse(error);
  }
}

/** An accepted change refreshes the open CREOMS tabs, so none of them offers it again. */
export const POST = signalStaffOnSuccess(post);
