import { z, ZodError } from "zod";
import { after } from "next/server";
import { getDatabase } from "@/lib/db";
import { createCancelReviews } from "@/lib/orders/cancel-review";
import { verifyCreomsCredential } from "@/lib/orders/creoms-credential";
import { publishAfterCommit, publishCustomerOrderEvent } from "@/lib/orders/live-events";
import { createOrderStore } from "@/lib/orders/orders";
import { textField } from "@/lib/validators/fields";

export const runtime = "nodejs";

const reason = textField("Reason", { min: 1, max: 1000, pattern: /^[^<>\p{Cc}]+$/u, patternMessage: "Enter plain text without markup or control characters", rejectInvisible: true });
const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("open"), requestId: z.uuid(), reason }).strict(),
  z.object({ action: z.literal("close"), requestId: z.uuid() }).strict(),
]);

/**
 * Staff asked a Manager to cancel this Order before dispatch (owner's request, 2026-12-13): CREOMS opens the review so the
 * Customer sees "Cancellation in review" with the reason, and closes it when a Manager declines. Approving cancels the
 * Order through the usual status change. Only CREOMS's signed credential may call it.
 */
export async function POST(request: Request, context: RouteContext<"/api/internal/orders/[id]/cancel-review">) {
  if (!verifyCreomsCredential(request.headers)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const id = Number((await context.params).id);
  if (!Number.isSafeInteger(id) || id < 1) return Response.json({ error: "Invalid Order number." }, { status: 400 });
  try {
    const body = input.parse(await request.json());
    const reviews = createCancelReviews(getDatabase());
    const result = body.action === "open" ? await reviews.open(id, body.requestId, body.reason) : await reviews.close(id, body.requestId);
    after(() => publishAfterCommit(createOrderStore(getDatabase()).customerIdForOrder(id), { type: "order.updated", orderId: String(id) }, publishCustomerOrderEvent));
    return Response.json(result);
  } catch (e) {
    if (e instanceof ZodError) return Response.json({ error: e.issues[0].message }, { status: 400 });
    if (e instanceof SyntaxError) return Response.json({ error: "Invalid JSON." }, { status: 400 });
    return Response.json({ error: "The cancellation review could not be saved. Try again." }, { status: 503 });
  }
}
