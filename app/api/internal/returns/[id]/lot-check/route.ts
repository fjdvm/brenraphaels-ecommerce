import { getDatabase } from "@/lib/db";
import { creomsReturnCredential, verifyCreomsCredential } from "@/lib/orders/creoms-credential";
import { createReturnLots, ReturnLotError } from "@/lib/returns/return-lots";

export const runtime = "nodejs";
const NO_STORE = { "Cache-Control": "no-store" };

/** Whether each returned item's lot code exists in IMS and holds that product. Read on demand when CREOMS opens the Return. */
export async function GET(request: Request, context: RouteContext<"/api/internal/returns/[id]/lot-check">) {
  if (!verifyCreomsCredential(request.headers, new Date(), creomsReturnCredential)) return Response.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  const { id } = await context.params;
  const returnId = Number(id);
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(returnId)) return Response.json({ error: "Invalid Return id." }, { status: 400, headers: NO_STORE });
  try {
    return Response.json({ items: await createReturnLots(getDatabase()).check(returnId) }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ReturnLotError) return Response.json({ error: error.message }, { status: error.status, headers: NO_STORE });
    return Response.json({ error: "The lot codes could not be checked. Try again." }, { status: 503, headers: NO_STORE });
  }
}
