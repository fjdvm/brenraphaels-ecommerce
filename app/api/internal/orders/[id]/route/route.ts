import { getDatabase } from "@/lib/db";
import { verifyCreomsCredential } from "@/lib/orders/creoms-credential";
import { orderDeliveryRoute } from "@/lib/orders/delivery-route";

export const runtime = "nodejs";
export const maxDuration = 15;

/**
 * Read-only: the road route from the shop to the Order's checkout pin, for CREOMS's Delivery map when Lalamove gives no
 * live route (a manual booking, or Lalamove not answering; fjdvm/epic-crms#842). CREOMS asks only when a person opens or
 * refreshes the page. `route` is null when the Order has no checkout pin; 404 when there is no such Order.
 */
export async function GET(request: Request, context: RouteContext<"/api/internal/orders/[id]/route">) {
  if (!verifyCreomsCredential(request.headers)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const orderId = Number((await context.params).id);
  if (!Number.isSafeInteger(orderId) || orderId < 1) return Response.json({ error: "Invalid Order id." }, { status: 400 });
  try {
    const found = await orderDeliveryRoute(getDatabase(), orderId);
    if (!found) return Response.json({ error: "Order was not found." }, { status: 404 });
    return Response.json(found, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("The delivery route could not be read", error);
    return Response.json({ error: "The route could not be read. Try again." }, { status: 503 });
  }
}
