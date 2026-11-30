import { retryRefund } from "@/lib/refunds/issue-refund";
import { liveRefundDeps, refundResponse, refusalResponse, refuseUnlessCreoms } from "@/lib/refunds/internal-http";

export const runtime = "nodejs";
export const maxDuration = 30;

/** A Manager sends a failed refund again. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const refused = refuseUnlessCreoms(request);
  if (refused) return refused;
  const { id } = await params;
  try {
    return refundResponse(await retryRefund(liveRefundDeps(), id));
  } catch (error) {
    return refusalResponse(error);
  }
}
