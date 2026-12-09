import { checkRefund } from "@/lib/refunds/issue-refund";
import { liveRefundDeps, refundResponse, refusalResponse, refuseUnlessCreoms } from "@/lib/refunds/internal-http";
import { signalStaffOnSuccess } from "@/lib/orders/staff-signal-route";

export const runtime = "nodejs";
export const maxDuration = 30;

/** A Manager asks Xendit about a pending refund (on their click, never on a timer). It never sends money twice. */
async function post(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const refused = refuseUnlessCreoms(request);
  if (refused) return refused;
  const { id } = await params;
  try {
    return refundResponse(await checkRefund(liveRefundDeps(), id));
  } catch (error) {
    return refusalResponse(error);
  }
}

/** An accepted change refreshes the open CREOMS tabs, so none of them offers it again. */
export const POST = signalStaffOnSuccess(post);
