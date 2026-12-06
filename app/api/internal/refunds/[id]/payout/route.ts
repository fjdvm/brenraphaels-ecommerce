import { switchToPayout } from "@/lib/refunds/issue-refund";
import { liveRefundDeps, refundResponse, refusalResponse, refuseUnlessCreoms } from "@/lib/refunds/internal-http";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * A Manager pays a refused GCash or Maya refund to an account instead (epic-crms#914). The refund waits for the Customer's
 * account and they are emailed the link. CREOMS records who switched it.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const refused = refuseUnlessCreoms(request);
  if (refused) return refused;
  const { id } = await params;
  try {
    return refundResponse(await switchToPayout(liveRefundDeps(), id));
  } catch (error) {
    return refusalResponse(error);
  }
}
