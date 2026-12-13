import { z } from "zod";

import { recordManualRefund } from "@/lib/refunds/issue-refund";
import { liveRefundDeps, NO_STORE, refundResponse, refusalResponse, refuseUnlessCreoms } from "@/lib/refunds/internal-http";
import { staffPersonNameField, transferReferenceField } from "@/lib/validators/staff";
import { signalStaffOnSuccess } from "@/lib/orders/staff-signal-route";

export const runtime = "nodejs";

const manualInput = z.object({
  amountInCentavos: z.number().int().positive().max(1_000_000_000),
  proofFileId: z.string().trim().min(1).max(200),
  reference: transferReferenceField({ min: 1, max: 100 }),
  recordedByName: staffPersonNameField("Recorded by"),
});

/**
 * A Manager sent a refund outside the system and marks it Refunded with the amount sent (owner's decision, 2026-12-13).
 * The transfer's reference number and a screenshot of it are required.
 */
async function post(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const refused = refuseUnlessCreoms(request);
  if (refused) return refused;
  const parsed = manualInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "The amount sent, the reference number and the screenshot are required." }, { status: 400, headers: NO_STORE });
  const { id } = await params;
  try {
    return refundResponse(await recordManualRefund(liveRefundDeps(), id, parsed.data));
  } catch (error) {
    return refusalResponse(error);
  }
}

/** An accepted change refreshes the open CREOMS tabs, so none of them offers it again. */
export const POST = signalStaffOnSuccess(post);
