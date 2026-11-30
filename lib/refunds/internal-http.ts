import { after } from "next/server";

import { getDatabase } from "@/lib/db";
import { creomsRefundCredential, verifyCreomsCredential } from "@/lib/orders/creoms-credential";
import { scheduleOrdersChanged } from "@/lib/orders/staff-signal";
import { createXenditClient, xenditConfig } from "@/lib/payments/xendit";

import { refundMailer, RefundRefused, type RefundDeps, type RefundMailer } from "./issue-refund";
import { toRefundView, type Refund } from "./store";

export const NO_STORE = { "Cache-Control": "no-store" };

/** Null when CREOMS's refund credential is valid; otherwise the 401 to answer. */
export function refuseUnlessCreoms(request: Request): Response | null {
  return verifyCreomsCredential(request.headers, new Date(), creomsRefundCredential)
    ? null
    : Response.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
}

/** The live dependencies: the database, Xendit (null when not set up) and emails sent after the response. */
export function liveRefundDeps(): RefundDeps {
  const db = getDatabase();
  const config = xenditConfig();
  const mailer = refundMailer(db);
  const mail: RefundMailer = async (kind, refund) => { after(() => mailer(kind, refund)); };
  return { db, xendit: config ? createXenditClient(config) : null, mail };
}

export function refundResponse(refund: Refund) {
  scheduleOrdersChanged();
  return Response.json({ refund: toRefundView(refund) }, { headers: NO_STORE });
}

export function refusalResponse(error: unknown) {
  if (error instanceof RefundRefused) return Response.json({ error: error.message }, { status: error.status, headers: NO_STORE });
  console.error("A refund request from CREOMS failed", error);
  return Response.json({ error: "The refund could not be saved. Try again." }, { status: 500, headers: NO_STORE });
}
