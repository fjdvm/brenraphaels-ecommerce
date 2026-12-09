import { switchToPayout } from "@/lib/refunds/issue-refund";
import { liveRefundDeps, refundResponse, refusalResponse, refuseUnlessCreoms } from "@/lib/refunds/internal-http";
import { signalStaffOnSuccess } from "@/lib/orders/staff-signal-route";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * A Manager pays a refused GCash or Maya refund to an account instead (epic-crms#914). The refund waits for the Customer's
 * account and they are emailed the link. CREOMS records who switched it.
 */
async function post(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const refused = refuseUnlessCreoms(request);
  if (refused) return refused;
  const { id } = await params;
  try {
    return refundResponse(await switchToPayout(liveRefundDeps(), id));
  } catch (error) {
    return refusalResponse(error);
  }
}

/** An accepted change refreshes the open CREOMS tabs, so none of them offers it again. */
export const POST = signalStaffOnSuccess(post);
