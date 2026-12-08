import { createLalamoveClient, lalamoveConfig } from "@/lib/couriers/lalamove";
import { currentVisitor } from "@/lib/customer/current-visitor";
import { getDatabase } from "@/lib/db";
import { createDeliveryPhotoReader } from "@/lib/orders/delivery-photo";
import { positiveIntegerField } from "@/lib/validators/fields";

export const runtime = "nodejs";

/** Only the owning Customer is sent to the photo (Staff's, or Lalamove's proof of delivery); the signed address is never stored. */
export async function GET(_request: Request, context: RouteContext<"/api/orders/[id]/delivery-photo">) {
  const visitor = await currentVisitor();
  if (visitor.state !== "customer") {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  const orderId = positiveIntegerField("Order ID").safeParse(id);
  if (!orderId.success) {
    return Response.json({ error: "Invalid Order ID" }, { status: 400 });
  }
  try {
    const config = lalamoveConfig();
    const url = await createDeliveryPhotoReader(getDatabase(), fetch, config ? createLalamoveClient(config) : null)(visitor.customer.userId, orderId.data);
    if (!url) return Response.json({ error: "No photo" }, { status: 404 });
    return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Delivery photo could not be loaded", error);
    return Response.json({ error: "Delivery photo could not be loaded." }, { status: 502 });
  }
}
