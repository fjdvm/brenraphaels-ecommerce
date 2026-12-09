import { currentVisitor } from "@/lib/customer/current-visitor";
import { giveRefundDestination } from "@/lib/refunds/customer-destination";
import { RefundRefused } from "@/lib/refunds/issue-refund";
import { liveRefundDeps } from "@/lib/refunds/internal-http";
import { toRefundView } from "@/lib/refunds/store";
import { scheduleOrdersChanged } from "@/lib/orders/staff-signal";
import { publishAfterResponse } from "@/lib/orders/live-events";
import { refundDestinationInput } from "@/lib/returns/refund-destination";

export const runtime = "nodejs";
export const maxDuration = 30;

const noStore = { "Cache-Control": "private, no-store" };

/** The signed-in Customer gives the account for a refund that is waiting for one; the money is then sent. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const visitor = await currentVisitor();
  if (visitor.state !== "customer") return Response.json({ error: "Sign in as a Customer to continue." }, { status: 401, headers: noStore });
  const parsed = refundDestinationInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Check your account details." }, { status: 400, headers: noStore });
  const { id } = await params;
  try {
    const refund = await giveRefundDestination(liveRefundDeps(), visitor.customer.userId, id, parsed.data);
    scheduleOrdersChanged();
    publishAfterResponse(visitor.customer.userId, { type: "order.updated", orderId: String(refund.orderId) });
    return Response.json({ refund: toRefundView(refund) }, { headers: noStore });
  } catch (error) {
    if (error instanceof RefundRefused) return Response.json({ error: error.message }, { status: error.status, headers: noStore });
    console.error("A refund destination could not be saved", error);
    return Response.json({ error: "We couldn't save your account details. Please try again." }, { status: 500, headers: noStore });
  }
}
