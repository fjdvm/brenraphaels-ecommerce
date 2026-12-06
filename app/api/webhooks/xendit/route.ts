import { getDatabase } from "@/lib/db";
import { scheduleStaffSignal } from "@/lib/notifications/staff-signal";
import { applyOldRedeliveryInvoice, isRedeliveryExternalId } from "@/lib/orders/old-redelivery-fee";
import { settleXenditInvoice } from "@/lib/orders/settle-invoice";
import { createXenditClient, verifyCallbackToken, xenditConfig } from "@/lib/payments/xendit";

export const maxDuration = 15;
export const runtime = "nodejs";

/**
 * Xendit's invoice webhook (Payment Links: paid, expired, paid after expiry). The callback token proves it came from our
 * Xendit account, and the invoice is then read back from Xendit, so the body is never trusted for status or amount.
 * Answers 200 for anything handled or deliberately ignored, so Xendit does not keep retrying it.
 */
export async function POST(request: Request) {
  const config = xenditConfig();
  if (!config) return Response.json({ error: "Online payment is not set up." }, { status: 503 });
  if (!verifyCallbackToken(config, request.headers.get("x-callback-token"))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  let id: unknown;
  try {
    ({ id } = (await request.json()) as { id?: unknown });
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  // Xendit's "Test and save" sends a sample invoice that does not exist on the account.
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{6,64}$/.test(id)) return Response.json({ ok: true, ignored: "no invoice id" });

  let invoice;
  try {
    invoice = await createXenditClient(config).getInvoice(id);
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 404) return Response.json({ ok: true, ignored: "unknown invoice" });
    console.error("Xendit invoice could not be read back", error);
    return Response.json({ error: "Try again later." }, { status: 503 });
  }

  if (isRedeliveryExternalId(invoice.externalId)) {
    // An old redelivery fee link (redelivery retired 2026-12-07): a payment is flagged for a Manager to review and refund.
    const outcome = await applyOldRedeliveryInvoice(getDatabase(), invoice);
    if (outcome.kind === "needs-manager-review") scheduleStaffSignal("Order");
    return Response.json({ ok: true, outcome: outcome.kind });
  }
  const outcome = await settleXenditInvoice(getDatabase(), invoice);
  return Response.json({ ok: true, outcome: outcome.kind });
}
