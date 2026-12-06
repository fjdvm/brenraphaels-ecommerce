import { after } from "next/server";
import { z, ZodError } from "zod";
import { staffAttribution } from "@/lib/validators/staff";
import { cancellationRequestInput } from "@/lib/orders/cancellations";
import { getDatabase } from "@/lib/db";
import { verifyCreomsCredential } from "@/lib/orders/creoms-credential";
import { createOrderCancellations, CancellationError, staffCancellationRequestInput, cancellationSettlementInput } from "@/lib/orders/cancellations";
import { verifyRefundProof, InvalidRefundProof } from "@/lib/returns/refund-proof";
import { createStockReservations } from "@/lib/orders/stock-reservations";
import { scheduleStaffSignal } from "@/lib/notifications/staff-signal";
import { scheduleOrdersChanged } from "@/lib/orders/staff-signal";
import { publishAfterCommit, publishCustomerOrderEvent } from "@/lib/orders/live-events";
import { createOrderStore } from "@/lib/orders/orders";
import { refundCancelledOrder } from "@/lib/refunds/cancellation-refund";
import { liveRefundDeps } from "@/lib/refunds/internal-http";
import { toRefundView, type RefundView } from "@/lib/refunds/store";
import { createLossWriteOffs } from "@/lib/orders/loss-write-offs";
import { cancelCourierBeforePickup } from "@/lib/orders/courier-cancel";
import { createLalamoveClient, lalamoveConfig } from "@/lib/couriers/lalamove";

export async function POST(request: Request, context: RouteContext<"/api/internal/orders/[id]/cancellation">) {
  if (!verifyCreomsCredential(request.headers)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const id = Number((await context.params).id);
  if (!Number.isSafeInteger(id) || id < 1) return Response.json({ error: "Invalid Order number." }, { status: 400 });
  try {
    const raw = await request.json(), service = createOrderCancellations(getDatabase());
    let result;
    if (raw?.action === "decide") {
      const input = z.object({ action: z.literal("decide"), requestId: z.uuid(), decision: z.enum(["approved", "declined"]),
        reason: cancellationRequestInput.shape.reason, ...staffAttribution.shape }).strict().parse(raw);
      const decided = await service.decide(id, input.requestId, input.decision, input.reason, { id: input.staffId, name: input.staffName });
      result = decided;
      // Approved while the goods may still be at the shop: cancel the Lalamove booking before pickup, once (epic-crms#914).
      // Lalamove refusing never undoes the approval; the reason goes back to CREOMS to show on the approval.
      if (decided.status === "approved" && !decided.replayed && decided.dispatched) {
        const config = lalamoveConfig();
        result = { ...decided, courierCancel: await cancelCourierBeforePickup(getDatabase(), config ? createLalamoveClient(config) : null, id) };
      }
    } else if (raw?.action === "request") {
      const input = staffCancellationRequestInput.parse(raw);
      result = await service.request(id, { reason: input.reason }, { type: "staff", id: input.staffId, name: input.staffName });
      scheduleStaffSignal("Return");
    } else {
      const input = cancellationSettlementInput.parse(raw);
      if (input.refundProofFileId) await verifyRefundProof(input.refundProofFileId, id, fetch, { entityType: "order", role: "cancellation-refund-proof" });
      result = await service.settle(id, input);
      // The money goes back through Xendit unless a Manager already sent it by hand (an older settlement with proof).
      if (input.refundMethod && !input.refundProofFileId) {
        let refund: RefundView | null = null;
        try {
          const issued = await refundCancelledOrder(liveRefundDeps(), { orderId: id, approvedByName: input.staffName, source: "dispatched-cancellation", sourceId: result.requestId });
          refund = issued ? toRefundView(issued) : null;
          result = { ...result, refund };
        } catch (error) {
          console.error(`The refund for Order #${id} cancelled after dispatch could not be started`, error);
          result = { ...result, refundError: "The Order was cancelled, but its refund could not be started. Start it again from the Order." };
        }
      }
      // The company loss goes to IMS after the refund; IMS refusing or down never undoes the refund (a Manager retries it).
      if (result.stockOutcome === "write-off") {
        try { result = { ...result, writeOffs: await createLossWriteOffs(getDatabase()).send(id, input.staffName) }; }
        catch (error) { console.error(`The IMS write-off for Order #${id} could not be sent`, error); }
      }
    }
    scheduleOrdersChanged();
    after(async () => {
      await publishAfterCommit(createOrderStore(getDatabase()).customerIdForOrder(id), { type: "order.updated", orderId: String(id) }, publishCustomerOrderEvent);
      await createStockReservations(getDatabase()).sendPending();
    });
    return Response.json(result);
  } catch (e) {
    if (e instanceof ZodError) return Response.json({ error: e.issues[0].message }, { status: 400 });
    if (e instanceof SyntaxError) return Response.json({ error: "Invalid JSON." }, { status: 400 });
    if (e instanceof InvalidRefundProof) return Response.json({ error: e.message }, { status: 400 });
    if (e instanceof CancellationError) return Response.json({ error: e.message }, { status: 409 });
    return Response.json({ error: "Cancellation could not be confirmed. Refresh before retrying." }, { status: 503 });
  }
}
