import { scheduleOrdersChanged } from "@/lib/orders/staff-signal";
import { ZodError } from "zod";

import { getDatabase } from "@/lib/db";
import { creomsReturnCredential, verifyCreomsCredential } from "@/lib/orders/creoms-credential";
import { publishAfterCommit, publishCustomerOrderEvent } from "@/lib/orders/live-events";
import { parseInternalReturnReopen } from "@/lib/returns/internal-status";
import { notifyReturnChange } from "@/lib/returns/return-notices";
import { createReturnStore, ReturnTransitionError } from "@/lib/returns/returns";

export const runtime = "nodejs";

/**
 * Reopen for review (2026-12-08): a Manager in CREOMS sends a Return the Lot check rejected back to Pending Review with
 * a note. The storefront refuses any other rejection. The Customer is told it is being reviewed again.
 */
export async function POST(request: Request, context: RouteContext<"/api/internal/returns/[id]/reopen">) {
  if (!verifyCreomsCredential(request.headers, new Date(), creomsReturnCredential)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  const returnId = Number(id);
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(returnId)) {
    return Response.json({ error: "Invalid Return id." }, { status: 400 });
  }
  try {
    const { actor, decision } = parseInternalReturnReopen(await request.json());
    const db = getDatabase();
    const updated = await createReturnStore(db).transition(returnId, actor, decision);
    scheduleOrdersChanged();
    await publishAfterCommit(updated.customerId, {
      type: "return.updated", orderId: String(updated.orderId), returnId: String(updated.id),
    }, publishCustomerOrderEvent);
    await notifyReturnChange(db, updated);
    return Response.json({
      id: updated.id, status: updated.status,
      actedBy: { id: updated.actedBy.id, name: updated.actedBy.name, at: updated.actedBy.at.toISOString() },
    });
  } catch (error) {
    if (error instanceof ZodError) return Response.json({ error: error.issues[0].message }, { status: 400 });
    if (error instanceof SyntaxError) return Response.json({ error: "Invalid JSON body." }, { status: 400 });
    if (error instanceof ReturnTransitionError) {
      return Response.json({ error: error.message }, { status: error.message === "Return not found." ? 404 : 409 });
    }
    return Response.json({ error: "Reopening could not be confirmed. Refresh before retrying." }, { status: 503 });
  }
}
