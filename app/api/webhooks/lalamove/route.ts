import { createLalamoveClient, lalamoveConfig } from "@/lib/couriers/lalamove";
import { getDatabase } from "@/lib/db";
import { applyLalamoveEvent } from "@/lib/orders/lalamove-booking";
import { scheduleLalamoveEffects } from "@/lib/orders/lalamove-event-effects";
import { closeRejectedBooking } from "@/lib/orders/lalamove-stale";

export const runtime = "nodejs";
export const maxDuration = 15;

/**
 * Lalamove's webhook (driver assigned, status changed). The body must name our API key and one of our bookings; the booking
 * is then read back from Lalamove, so nothing in the body is trusted. Lalamove's registration check sends an empty or sample
 * body, which gets a plain 200.
 *
 * One exception: a body carrying our API key that reports the booking REJECTED, CANCELED or EXPIRED while we still have it
 * finding a rider. Lalamove's API can keep reading ASSIGNING_DRIVER after the second rider rejects, so the dead booking is
 * closed with Lalamove and the Order goes back to To ship at once (owner's decision, 2026-12-07). Without our key the body
 * is applied as usual. Each event logs its type, booking and reported status (no personal details).
 */
export async function POST(request: Request) {
  const config = lalamoveConfig();
  if (!config) return Response.json({ ok: true, ignored: "not set up" });
  let payload: { apiKey?: unknown; eventType?: unknown; data?: { order?: { orderId?: unknown; status?: unknown }; orderId?: unknown; status?: unknown } } = {};
  try {
    payload = await request.json();
  } catch {
    return Response.json({ ok: true, ignored: "no body" });
  }
  if (payload.apiKey !== undefined && payload.apiKey !== config.apiKey) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const lalamoveOrderId = payload.data?.order?.orderId ?? payload.data?.orderId;
  if (typeof lalamoveOrderId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(lalamoveOrderId)) return Response.json({ ok: true, ignored: "no order id" });

  const reported = payload.data?.order?.status ?? payload.data?.status;
  const reportedStatus = typeof reported === "string" ? reported.slice(0, 32) : null;
  console.info(`Lalamove webhook ${String(payload.eventType ?? "event").slice(0, 40)} for booking ${lalamoveOrderId}: ${reportedStatus ?? "no status"}`);

  try {
    const db = getDatabase();
    const client = createLalamoveClient(config);
    const closed = payload.apiKey === config.apiKey && reportedStatus ? await closeRejectedBooking(db, client, lalamoveOrderId, reportedStatus) : null;
    const outcome = closed ?? await applyLalamoveEvent(db, client, lalamoveOrderId);
    scheduleLalamoveEffects(db, outcome);
    return Response.json({ ok: true, outcome: outcome.kind });
  } catch (error) {
    console.error("Lalamove event could not be applied", error);
    return Response.json({ error: "Try again later." }, { status: 503 });
  }
}
