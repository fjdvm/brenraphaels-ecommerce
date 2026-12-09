import { ZodError } from "zod";

import { getDatabase } from "@/lib/db";
import { creomsReturnCredential, verifyCreomsCredential } from "@/lib/orders/creoms-credential";
import { createReturnLots, ReturnLotError } from "@/lib/returns/return-lots";
import { signalStaffOnSuccess } from "@/lib/orders/staff-signal-route";

export const runtime = "nodejs";
export const maxDuration = 30;
const NO_STORE = { "Cache-Control": "no-store" };

/**
 * After a Manager refunds a product that cannot come back, opens the IMS Stock Write-Off for its lot. Repeating is safe.
 * An IMS refusal is saved on the items and returned as `failed`, never as an error, so the refund is never in doubt.
 */
async function post(request: Request, context: RouteContext<"/api/internal/returns/[id]/ims-write-off">) {
  if (!verifyCreomsCredential(request.headers, new Date(), creomsReturnCredential)) return Response.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  const { id } = await context.params;
  const returnId = Number(id);
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(returnId)) return Response.json({ error: "Invalid Return id." }, { status: 400, headers: NO_STORE });
  try {
    return Response.json({ items: await createReturnLots(getDatabase()).writeOff(returnId, await request.json()) }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ZodError) return Response.json({ error: error.issues[0].message }, { status: 400, headers: NO_STORE });
    if (error instanceof SyntaxError) return Response.json({ error: "Invalid JSON body." }, { status: 400, headers: NO_STORE });
    if (error instanceof ReturnLotError) return Response.json({ error: error.message }, { status: error.status, headers: NO_STORE });
    return Response.json({ error: "The write-off could not be sent. Retry it." }, { status: 503, headers: NO_STORE });
  }
}

/** An accepted change refreshes the open CREOMS tabs, so none of them offers it again. */
export const POST = signalStaffOnSuccess(post);
