import { after } from "next/server";
import { ZodError } from "zod";

import { getDatabase } from "@/lib/db";
import { creomsReturnCredential, verifyCreomsCredential } from "@/lib/orders/creoms-credential";
import { createStockReservations } from "@/lib/orders/stock-reservations";
import { StockUnavailableError } from "@/lib/orders/stock";
import { createReturnInspections, InspectionError } from "@/lib/returns/inspection";
import { createReturnLots } from "@/lib/returns/return-lots";
import { orderReturnItems } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { signalStaffOnSuccess } from "@/lib/orders/staff-signal-route";

export const runtime = "nodejs";

/** CREOMS records Staff's inspection of a Return (restocking sellable items) or a Manager-approved write-off. Repeating is safe. */
async function post(request: Request, context: RouteContext<"/api/internal/returns/[id]/inspection">) {
  if (!verifyCreomsCredential(request.headers, new Date(), creomsReturnCredential)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await context.params;
  const returnId = Number(id);
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(returnId)) return Response.json({ error: "Invalid Return id." }, { status: 400 });
  try {
    const body = await request.json();
    const result = await createReturnInspections(getDatabase()).handle(returnId, body);
    after(async () => { await createStockReservations(getDatabase()).sendPending(); });
    if (result.action !== "write-off") return Response.json(result);
    // Damaged goods that came back are written off in IMS too, for the lot the Customer gave (owner's decision, 2026-12-06).
    // A refusal is saved on the items for CREOMS to show and retry; the write-off above stands either way.
    const db = getDatabase();
    const damaged = (await db.select({ orderLineId: orderReturnItems.orderLineId, state: orderReturnItems.imsWriteOffState })
      .from(orderReturnItems).where(and(eq(orderReturnItems.returnId, returnId), eq(orderReturnItems.condition, "damaged"))))
      .filter(item => item.state !== "sent").map(item => item.orderLineId).slice(0, 5);
    const imsWriteOff = damaged.length
      ? await createReturnLots(db).writeOff(returnId, { orderLineIds: damaged, staffId: body.staffId, staffName: body.staffName }).catch(() => [])
      : [];
    return Response.json({ ...result, imsWriteOff });
  } catch (error) {
    if (error instanceof ZodError) return Response.json({ error: error.issues[0].message }, { status: 400 });
    if (error instanceof SyntaxError) return Response.json({ error: "Invalid JSON body." }, { status: 400 });
    if (error instanceof InspectionError) return Response.json({ error: error.message }, { status: error.status });
    if (error instanceof StockUnavailableError) return Response.json({ error: error.message }, { status: 503 });
    return Response.json({ error: "The inspection could not be confirmed. Refresh the Return before retrying with the same inspection." }, { status: 503 });
  }
}

/** An accepted change refreshes the open CREOMS tabs, so none of them offers it again. */
export const POST = signalStaffOnSuccess(post);
