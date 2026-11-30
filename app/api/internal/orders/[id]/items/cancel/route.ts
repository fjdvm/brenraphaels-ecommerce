import { after } from "next/server";
import { z, ZodError } from "zod";
import { getDatabase } from "@/lib/db";
import { verifyCreomsCredential } from "@/lib/orders/creoms-credential";
import { createOrderStore, OrderStatusUpdateError } from "@/lib/orders/orders";
import { scheduleOrdersChanged } from "@/lib/orders/staff-signal";
import { publishAfterCommit, publishCustomerOrderEvent } from "@/lib/orders/live-events";
import { sendPendingCustomerNotifications } from "@/lib/notifications/outbox";
import { staffAttribution } from "@/lib/validators/staff";
import { and, eq, inArray } from "drizzle-orm";
import { orderLines, orders } from "@/lib/db/schema";
import { refundCancelledOrder } from "@/lib/refunds/cancellation-refund";
import { liveRefundDeps } from "@/lib/refunds/internal-http";
import { toRefundView, type RefundView } from "@/lib/refunds/store";

const cancellation = z.object({
  lineIds: z.array(z.number().int().positive()).min(1).max(100),
  expectedStatus: z.enum(["placed", "confirmed", "awaiting payment", "paid", "preparing"]),
  ...staffAttribution.shape,
}).strict();

export async function POST(request: Request, context: RouteContext<"/api/internal/orders/[id]/items/cancel">) {
  if (!verifyCreomsCredential(request.headers)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const id = Number((await context.params).id);
  if (!Number.isSafeInteger(id) || id < 1) return Response.json({ error: "Invalid Order id." }, { status: 400 });
  try {
    const input = cancellation.parse(await request.json());
    const db = getDatabase();
    const store = createOrderStore(db);
    // What the cancelled items cost, read before they are removed: a paid Order gets exactly that back.
    const [paid] = await db.select({ paidAt: orders.paidAt }).from(orders).where(eq(orders.id, id));
    const cancelledLines = paid?.paidAt
      ? await db.select().from(orderLines).where(and(eq(orderLines.orderId, id), inArray(orderLines.id, input.lineIds)))
      : [];
    const order = await store.cancelItems(id, input.lineIds, input, input.expectedStatus);
    scheduleOrdersChanged();
    let refund: RefundView | null = null;
    let refundError: string | null = null;
    const amountInCentavos = cancelledLines.reduce((sum, line) => sum + line.priceInCentavos * line.quantity, 0);
    if (amountInCentavos > 0) {
      try {
        const issued = await refundCancelledOrder(liveRefundDeps(), { orderId: id, approvedByName: input.staffName, items: { lineIds: input.lineIds, amountInCentavos } });
        refund = issued ? toRefundView(issued) : null;
      } catch (error) {
        console.error(`The refund for cancelled items on Order #${id} could not be started`, error);
        refundError = "The items were cancelled, but their refund could not be started. Start it again from the Order.";
      }
    }
    after(async () => {
      await publishAfterCommit(store.customerIdForOrder(id), { type: "order.updated", orderId: String(id) }, publishCustomerOrderEvent);
      await sendPendingCustomerNotifications(getDatabase(), id);
    });
    return Response.json(refund || refundError ? { ...order, ...(refund ? { refund } : {}), ...(refundError ? { refundError } : {}) } : order);
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof ZodError) return Response.json({ error: "Choose this Order's whole line items to cancel." }, { status: 400 });
    if (error instanceof OrderStatusUpdateError) return Response.json({ error: error.message }, { status: 409 });
    return Response.json({ error: "Item cancellation could not be confirmed. Refresh before retrying." }, { status: 503 });
  }
}
