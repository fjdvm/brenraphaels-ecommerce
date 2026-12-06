import { ZodError } from "zod";

import { getDatabase } from "@/lib/db";
import { creomsReturnCredential, verifyCreomsCredential } from "@/lib/orders/creoms-credential";
import { createReturnLots, ReturnLotError } from "@/lib/returns/return-lots";

export const runtime = "nodejs";
const NO_STORE = { "Cache-Control": "no-store" };

/** Staff or a Manager corrects the lot code of returned items in CREOMS, before the Return is decided or written off. */
export async function POST(request: Request, context: RouteContext<"/api/internal/returns/[id]/lot-codes">) {
  if (!verifyCreomsCredential(request.headers, new Date(), creomsReturnCredential)) return Response.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  const { id } = await context.params;
  const returnId = Number(id);
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(returnId)) return Response.json({ error: "Invalid Return id." }, { status: 400, headers: NO_STORE });
  try {
    return Response.json(await createReturnLots(getDatabase()).changeLotCodes(returnId, await request.json()), { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ZodError) return Response.json({ error: error.issues[0].message }, { status: 400, headers: NO_STORE });
    if (error instanceof SyntaxError) return Response.json({ error: "Invalid JSON body." }, { status: 400, headers: NO_STORE });
    if (error instanceof ReturnLotError) return Response.json({ error: error.message }, { status: error.status, headers: NO_STORE });
    return Response.json({ error: "The lot codes could not be saved. Try again." }, { status: 503, headers: NO_STORE });
  }
}
