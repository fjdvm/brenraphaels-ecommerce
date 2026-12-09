import { z } from "zod";

import { creomsReturnCredential, verifyCreomsCredential } from "@/lib/orders/creoms-credential";
import { liveRefundDeps, NO_STORE, refundResponse, refusalResponse } from "@/lib/refunds/internal-http";
import { issueReturnRefund } from "@/lib/refunds/return-refund";
import { staffAttribution, staffReasonField } from "@/lib/validators/staff";
import { signalStaffOnSuccess } from "@/lib/orders/staff-signal-route";

export const runtime = "nodejs";
export const maxDuration = 30;

const input = z.object({ ...staffAttribution.shape, deliveryFeeReason: staffReasonField("Delivery fee reason").optional() }).strict();

/** A Manager refunds a Return from CREOMS: Xendit sends the money, and the Return becomes Refunded once Xendit confirms. */
async function post(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!verifyCreomsCredential(request.headers, new Date(), creomsReturnCredential)) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }
  const { id } = await params;
  const returnId = Number(id);
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(returnId)) return Response.json({ error: "Invalid Return id." }, { status: 400, headers: NO_STORE });
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Name the Manager who approved the refund." }, { status: 400, headers: NO_STORE });
  try {
    return refundResponse(await issueReturnRefund(liveRefundDeps(), returnId, parsed.data));
  } catch (error) {
    return refusalResponse(error);
  }
}

/** An accepted change refreshes the open CREOMS tabs, so none of them offers it again. */
export const POST = signalStaffOnSuccess(post);
