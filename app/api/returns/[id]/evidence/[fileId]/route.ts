import { currentVisitor } from "@/lib/customer/current-visitor";
import { getDatabase } from "@/lib/db";
import { listCustomerReturns } from "@/lib/returns/customer-reads";
import { gatewayTicketFiles } from "@/lib/support/ticket-files";
import { positiveIntegerField } from "@/lib/validators/fields";

const notFound = () => new Response("Not found", { status: 404 });

/** Sends the Customer who owns a Return to one of its own photos or its video, at a short-lived address. */
export async function GET(_request: Request, context: RouteContext<"/api/returns/[id]/evidence/[fileId]">) {
  const { id: idParam, fileId } = await context.params;
  const id = positiveIntegerField("Return ID", { max: 2147483647 }).safeParse(idParam);
  if (!id.success) return notFound();

  const visitor = await currentVisitor();
  if (visitor.state !== "customer") return notFound();

  try {
    const returns = await listCustomerReturns(getDatabase(), visitor.customer.userId);
    const entry = returns.find((row) => row.id === id.data);
    // Only a File this Return holds: never one named by another Return or another Customer.
    if (!entry || !(entry.photoFileIds.includes(fileId) || entry.videoFileId === fileId)) return notFound();

    const url = await gatewayTicketFiles().viewUrl(fileId);
    return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Return evidence could not be reached in file-storage", error);
    return notFound();
  }
}
