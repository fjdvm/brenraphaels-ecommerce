import { ZodError } from "zod";

import { getDatabase } from "@/lib/db";
import { verifyCreomsCredential } from "@/lib/orders/creoms-credential";
import { createLossWriteOffs, lossWriteOffRetryInput } from "@/lib/orders/loss-write-offs";
import { signalStaffOnSuccess } from "@/lib/orders/staff-signal-route";

export const runtime = "nodejs";
export const maxDuration = 60;
const NO_STORE = { "Cache-Control": "no-store" };

/**
 * A Manager's Retry write-off in CREOMS: sends the company-loss write-offs of a cancelled Order that IMS refused or could
 * not take. Repeating is safe: each line keeps its IMS reference, so IMS returns the same write-off.
 */
async function post(request: Request, context: RouteContext<"/api/internal/orders/[id]/ims-write-off">) {
  if (!verifyCreomsCredential(request.headers)) return Response.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  const { id } = await context.params;
  const orderId = Number(id);
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(orderId)) return Response.json({ error: "Invalid Order number." }, { status: 400, headers: NO_STORE });
  try {
    const input = lossWriteOffRetryInput.parse(await request.json());
    const service = createLossWriteOffs(getDatabase());
    if (!(await service.list(orderId)).length) return Response.json({ error: "This Order has no write-off to send." }, { status: 404, headers: NO_STORE });
    return Response.json({ items: await service.send(orderId, input.staffName) }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ZodError) return Response.json({ error: error.issues[0].message }, { status: 400, headers: NO_STORE });
    if (error instanceof SyntaxError) return Response.json({ error: "Invalid JSON body." }, { status: 400, headers: NO_STORE });
    return Response.json({ error: "The write-off could not be sent. Retry it." }, { status: 503, headers: NO_STORE });
  }
}

/** An accepted change refreshes the open CREOMS tabs, so none of them offers it again. */
export const POST = signalStaffOnSuccess(post);
