import { after } from "next/server";
import { ZodError } from "zod";

import { createLalamoveClient, LalamoveError, lalamoveConfig } from "@/lib/couriers/lalamove";
import { getDatabase } from "@/lib/db";
import { scheduleStaffSignal } from "@/lib/notifications/staff-signal";
import { sendPendingCustomerNotifications } from "@/lib/notifications/outbox";
import { verifyCreomsCredential } from "@/lib/orders/creoms-credential";
import { LalamoveBookingError } from "@/lib/orders/lalamove-booking";
import { publishAfterCommit, publishCustomerOrderEvent } from "@/lib/orders/live-events";
import { createOrderStore } from "@/lib/orders/orders";
import { refreshRedeliveryFee, RedeliveryFeeError, requestRedeliveryFee } from "@/lib/orders/redelivery-fee";
import { scheduleOrdersChanged } from "@/lib/orders/staff-signal";
import { createStockReservations } from "@/lib/orders/stock-reservations";
import { createXenditClient, XenditError, xenditConfig } from "@/lib/payments/xendit";
import { siteUrl } from "@/lib/site/site-url";
import { staffAttribution } from "@/lib/validators/staff";

export const runtime = "nodejs";
export const maxDuration = 30;

const body = staffAttribution.strict();

function orderIdOf(raw: string): number | null {
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * A Manager sends the Customer a Xendit pay link for delivering a failed Order again (owner's decision, 2026-12-06).
 * CREOMS checks the Manager-level Role and records the action; this waits for Lalamove's quote and Xendit's invoice.
 */
export async function POST(request: Request, context: RouteContext<"/api/internal/orders/[id]/redelivery-fee">) {
  if (!verifyCreomsCredential(request.headers)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const orderId = orderIdOf((await context.params).id);
  if (orderId === null) return Response.json({ error: "Invalid Order id." }, { status: 400 });
  const lalamove = lalamoveConfig();
  const xendit = xenditConfig();
  if (!lalamove || !xendit) return Response.json({ error: "Lalamove and Xendit must both be set up to charge a redelivery fee." }, { status: 503 });

  try {
    const staff = body.parse(await request.json());
    const db = getDatabase();
    const fee = await requestRedeliveryFee(db, createLalamoveClient(lalamove), createXenditClient(xendit), orderId, {
      ...staff, returnUrl: `${siteUrl()}/profile/orders?order=${orderId}`,
    });
    if (!fee.replayed) {
      scheduleOrdersChanged();
      after(() => createStockReservations(db).sendPending().catch((error) => console.error("Redelivery fee email stays queued for the cron job", error)));
      after(() => sendPendingCustomerNotifications(db, orderId).catch((error) => console.error("Customer Notification delivery will be retried by the cron job", error)));
      after(() => publishAfterCommit(createOrderStore(db).customerIdForOrder(orderId), { type: "order.updated", orderId: String(orderId) }, publishCustomerOrderEvent));
    }
    return Response.json(fee);
  } catch (error) {
    if (error instanceof ZodError) return Response.json({ error: error.issues[0].message }, { status: 400 });
    if (error instanceof SyntaxError) return Response.json({ error: "Invalid JSON body." }, { status: 400 });
    if (error instanceof RedeliveryFeeError || error instanceof LalamoveBookingError) return Response.json({ error: error.message }, { status: error.message === "Order was not found." ? 404 : 409 });
    if (error instanceof LalamoveError) return Response.json({ error: `Lalamove could not quote the delivery: ${error.message}` }, { status: 502 });
    if (error instanceof XenditError) return Response.json({ error: `Xendit could not make the pay link: ${error.message}` }, { status: 502 });
    console.error("Redelivery fee could not be sent", error);
    return Response.json({ error: "The pay link could not be made. Try again." }, { status: 503 });
  }
}

/**
 * Read-only for CREOMS: the failed delivery's latest redelivery fee. A waiting one is read back from Xendit first, so a
 * missed webhook is caught when a person opens the Order (never on a timer).
 */
export async function GET(request: Request, context: RouteContext<"/api/internal/orders/[id]/redelivery-fee">) {
  if (!verifyCreomsCredential(request.headers)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const orderId = orderIdOf((await context.params).id);
  if (orderId === null) return Response.json({ error: "Invalid Order id." }, { status: 400 });
  const db = getDatabase();
  try {
    const xendit = xenditConfig();
    const { fee, paid } = await refreshRedeliveryFee(db, xendit ? createXenditClient(xendit) : null, orderId);
    if (paid) { scheduleOrdersChanged(); scheduleStaffSignal("Order"); }
    return Response.json({ fee }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Redelivery fee read failed", error);
    return Response.json({ error: "The redelivery fee could not be read. Try again." }, { status: 503 });
  }
}
