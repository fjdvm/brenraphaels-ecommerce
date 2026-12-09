import { z } from "zod";

import { recordManualRefund } from "@/lib/refunds/issue-refund";
import { liveRefundDeps, NO_STORE, refundResponse, refusalResponse, refuseUnlessCreoms } from "@/lib/refunds/internal-http";
import { staffPersonNameField, transferReferenceField } from "@/lib/validators/staff";
import { signalStaffOnSuccess } from "@/lib/orders/staff-signal-route";

export const runtime = "nodejs";

const manualInput = z.object({
  proofFileId: z.string().trim().min(1).max(200),
  reference: transferReferenceField({ min: 1, max: 100 }),
  recordedByName: staffPersonNameField("Recorded by"),
});

/** A Manager records a refund Xendit could not send as sent by hand, with the proof and the transfer reference. */
async function post(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const refused = refuseUnlessCreoms(request);
  if (refused) return refused;
  const parsed = manualInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "The proof and reference are required." }, { status: 400, headers: NO_STORE });
  const { id } = await params;
  try {
    return refundResponse(await recordManualRefund(liveRefundDeps(), id, parsed.data));
  } catch (error) {
    return refusalResponse(error);
  }
}

/** An accepted change refreshes the open CREOMS tabs, so none of them offers it again. */
export const POST = signalStaffOnSuccess(post);
