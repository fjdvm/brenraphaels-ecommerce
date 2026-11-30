import { after } from "next/server";

import { getDatabase } from "@/lib/db";
import { scheduleOrdersChanged } from "@/lib/orders/staff-signal";
import { createXenditClient, verifyCallbackToken, xenditConfig } from "@/lib/payments/xendit";
import { refundMailer, settleFromXendit, type RefundMailer } from "@/lib/refunds/issue-refund";
import { createRefundStore } from "@/lib/refunds/store";

export const maxDuration = 15;
export const runtime = "nodejs";

const ID = /^[A-Za-z0-9_-]{6,80}$/;

/**
 * Xendit's Refund and Payout webhooks. The callback token proves it came from our Xendit account; the refund or payout
 * is then read back from Xendit, so the body is never trusted for status or amount. Answers 200 for anything handled
 * or deliberately ignored, and 503 when Xendit cannot be read back, so Xendit tries again.
 */
export async function POST(request: Request) {
  const config = xenditConfig();
  if (!config) return Response.json({ error: "Online payment is not set up." }, { status: 503 });
  if (!verifyCallbackToken(config, request.headers.get("x-callback-token"))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { event?: unknown; data?: Record<string, unknown> };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const event = typeof body.event === "string" ? body.event : "";
  const kind = event.startsWith("refund.") ? "refund" : /(^|_)payout\./.test(event) ? "payout" : null;
  if (!kind) return Response.json({ ok: true, ignored: "event" });

  const data = body.data ?? {};
  const id = [data.refund_id, data.payout_id, data.id].find((value): value is string => typeof value === "string" && ID.test(value));
  const reference = typeof data.reference_id === "string" && /^ref_[A-Za-z0-9_-]{1,80}$/.test(data.reference_id) ? data.reference_id : undefined;
  const db = getDatabase();
  const store = createRefundStore(db);
  // Xendit's "Test and save" sends a sample that is none of our refunds; our own reference finds one whose id we never saved.
  if (!id || !((await store.byXenditId(id)) ?? (reference?.startsWith("ref_") ? await store.byId(reference) : null))) {
    return Response.json({ ok: true, ignored: "unknown refund" });
  }

  const mailer = refundMailer(db);
  const mail: RefundMailer = async (mailKind, refund) => { after(() => mailer(mailKind, refund)); };
  let result;
  try {
    result = await settleFromXendit({ db, xendit: createXenditClient(config), mail }, kind, id, reference);
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 404) return Response.json({ ok: true, ignored: "unknown at Xendit" });
    console.error(`Xendit ${kind} ${id} could not be read back`, error);
    return Response.json({ error: "Try again later." }, { status: 503 });
  }
  if (result.outcome === "succeeded" || result.outcome === "failed") scheduleOrdersChanged();
  if (result.outcome === "failed") console.error(`Refund ${result.refund?.id} for Order #${result.refund?.orderId} failed at Xendit: ${result.refund?.failureReason}`);
  return Response.json({ ok: true, outcome: result.outcome });
}
