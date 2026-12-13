import { and, eq, inArray } from "drizzle-orm";

import { currentVisitor } from "@/lib/customer/current-visitor";
import { getDatabase } from "@/lib/db";
import { orderRefunds } from "@/lib/db/schema";
import { gatewayTicketFiles } from "@/lib/support/ticket-files";

const notFound = () => new Response("Not found", { status: 404 });
const ID = /^ref_[A-Za-z0-9_-]{1,80}$/;

/**
 * Sends the Customer who owns a refund to the screenshot of the transfer the Manager attached when marking it Refunded
 * (owner's decision, 2026-12-13). Another Customer's refund, or one not yet refunded, is "not found".
 */
export async function GET(_request: Request, context: RouteContext<"/api/refunds/[id]/proof">) {
  const { id } = await context.params;
  if (!ID.test(id)) return notFound();
  const visitor = await currentVisitor();
  if (visitor.state !== "customer") return notFound();
  try {
    const [refund] = await getDatabase().select({ proofFileId: orderRefunds.proofFileId }).from(orderRefunds)
      .where(and(eq(orderRefunds.id, id), eq(orderRefunds.customerId, visitor.customer.userId), inArray(orderRefunds.status, ["manual-done", "succeeded"])));
    if (!refund?.proofFileId) return notFound();
    const url = await gatewayTicketFiles().viewUrl(refund.proofFileId);
    return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("A refund's transfer screenshot could not be reached in file-storage", error);
    return notFound();
  }
}
