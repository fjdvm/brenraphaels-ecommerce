import { z } from "zod";

import { refundSources } from "@/lib/db/schema";
import { issueRefund } from "@/lib/refunds/issue-refund";
import { liveRefundDeps, NO_STORE, refundResponse, refusalResponse, refuseUnlessCreoms } from "@/lib/refunds/internal-http";
import { createRefundStore, toRefundView } from "@/lib/refunds/store";
import { getDatabase } from "@/lib/db";
import { staffPersonNameField } from "@/lib/validators/staff";
import { signalStaffOnSuccess } from "@/lib/orders/staff-signal-route";

export const runtime = "nodejs";
export const maxDuration = 30;

const issueInput = z.object({
  orderId: z.number().int().positive(),
  source: z.enum(refundSources),
  sourceId: z.string().trim().min(1).max(100),
  amountInCentavos: z.number().int().positive(),
  approvedByName: staffPersonNameField("Approved by"),
  reason: z.enum(["CANCELLATION", "REQUESTED_BY_CUSTOMER"]),
});

/**
 * Issues one refund after a Manager approved it in CREOMS (CREOMS checks the permission). Xendit sends the money; a
 * refusal is not an error here: the refund comes back failed with Xendit's reason, so CREOMS can show it and retry.
 */
async function post(request: Request) {
  const refused = refuseUnlessCreoms(request);
  if (refused) return refused;
  const parsed = issueInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "The refund details are not valid." }, { status: 400, headers: NO_STORE });
  try {
    return refundResponse(await issueRefund(liveRefundDeps(), parsed.data));
  } catch (error) {
    return refusalResponse(error);
  }
}

const parseDate = (value: string | null) => {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/** Every refund created in [from, to), newest first, for CREOMS's Transactions page. Read on open, never polled. */
export async function GET(request: Request) {
  const refused = refuseUnlessCreoms(request);
  if (refused) return refused;
  const url = new URL(request.url);
  const from = parseDate(url.searchParams.get("from"));
  const to = parseDate(url.searchParams.get("to"));
  if (from === null || to === null) return Response.json({ error: "from and to must be ISO dates." }, { status: 400, headers: NO_STORE });
  const refunds = await createRefundStore(getDatabase()).list({ from, to });
  return Response.json({ refunds: refunds.map(toRefundView) }, { headers: NO_STORE });
}

/** An accepted change refreshes the open CREOMS tabs, so none of them offers it again. */
export const POST = signalStaffOnSuccess(post);
