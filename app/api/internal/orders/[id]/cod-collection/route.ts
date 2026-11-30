import { ZodError, z } from "zod";

import { getDatabase } from "@/lib/db";
import { CodCollectionError, recordCodCollection } from "@/lib/orders/cod-collection";
import { verifyCreomsCredential } from "@/lib/orders/creoms-credential";
import { scheduleOrdersChanged } from "@/lib/orders/staff-signal";
import { staffAttribution } from "@/lib/validators/staff";

export const runtime = "nodejs";

const body = z.object({ amountInCentavos: z.number().int().nonnegative(), ...staffAttribution.shape }).strict();

/** Staff record the cash collected on a Cash on Delivery Order that Lalamove marked delivered. Money: never optimistic. */
export async function POST(request: Request, context: RouteContext<"/api/internal/orders/[id]/cod-collection">) {
  if (!verifyCreomsCredential(request.headers)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const orderId = Number((await context.params).id);
  if (!Number.isSafeInteger(orderId) || orderId < 1) return Response.json({ error: "Invalid Order id." }, { status: 400 });
  try {
    const result = await recordCodCollection(getDatabase(), orderId, body.parse(await request.json()));
    if (!result.replayed) scheduleOrdersChanged();
    return Response.json(result);
  } catch (error) {
    if (error instanceof ZodError) return Response.json({ error: error.issues[0].message }, { status: 400 });
    if (error instanceof SyntaxError) return Response.json({ error: "Invalid JSON body." }, { status: 400 });
    if (error instanceof CodCollectionError) return Response.json({ error: error.message }, { status: error.message === "Order was not found." ? 404 : 409 });
    return Response.json({ error: "The cash could not be recorded. Refresh before retrying." }, { status: 503 });
  }
}
