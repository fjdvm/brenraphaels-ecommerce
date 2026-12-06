import { and, eq } from "drizzle-orm";
import { orders, orderCancellations } from "@/lib/db/schema";
import { currentVisitor } from "@/lib/customer/current-visitor";
import { getDatabase } from "@/lib/db";
import { isSameOrigin } from "@/lib/security/same-origin";

const DISPATCHED_NOT_CANCELLABLE = "This Order is already on its way, so it can no longer be cancelled. If something is wrong when it arrives, request a refund.";

/**
 * A Customer can no longer cancel an Order once it is in To receive (owner's decision, 2026-12-06): it is already on its
 * way, so a problem after it arrives is a Return. A Manager's own cancellation after dispatch stays in CREOMS.
 */
export async function POST(request: Request, context: RouteContext<"/api/orders/[id]/cancellation">) {
  const visitor = await currentVisitor();
  if (visitor.state !== "customer") return Response.json({ error: "Sign in as a Customer to continue." }, { status: 401 });
  if (!isSameOrigin(request)) return Response.json({ error: "Request origin is not allowed." }, { status: 403 });
  const id = Number((await context.params).id);
  if (!Number.isSafeInteger(id) || id < 1) return Response.json({ error: "Invalid Order number." }, { status: 400 });
  return Response.json({ error: DISPATCHED_NOT_CANCELLABLE }, { status: 409 });
}

export async function GET(_request: Request, context: RouteContext<"/api/orders/[id]/cancellation">) {
  const visitor = await currentVisitor();
  if (visitor.state !== "customer") return Response.json({ error: "Sign in as a Customer to continue." }, { status: 401 });
  const id = Number((await context.params).id);
  if (!Number.isSafeInteger(id) || id < 1) return Response.json({ error: "Invalid Order number." }, { status: 400 });
  const [row] = await getDatabase().select({ requestId: orderCancellations.id, state: orderCancellations.status, approval: orderCancellations.approvalStatus, declineReason: orderCancellations.declineReason })
    .from(orderCancellations).innerJoin(orders, eq(orders.id, orderCancellations.orderId)).where(and(eq(orders.id, id), eq(orders.customerId, visitor.customer.userId)));
  if (!row) return Response.json({ error: "Cancellation request was not found." }, { status: 404 });
  return Response.json({ requestId: row.requestId, status: row.state === "waiting-manager" ? row.approval : row.state, declineReason: row.declineReason });
}
