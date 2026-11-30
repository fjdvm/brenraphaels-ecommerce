import { after } from "next/server";

import { createLalamoveClient, lalamoveConfig } from "@/lib/couriers/lalamove";
import { getDatabase } from "@/lib/db";
import { applyLalamoveEvent } from "@/lib/orders/lalamove-booking";
import { publishAfterCommit, publishCustomerOrderEvent } from "@/lib/orders/live-events";
import { createOrderStore } from "@/lib/orders/orders";
import { scheduleOrdersChanged } from "@/lib/orders/staff-signal";

export const runtime = "nodejs";
export const maxDuration = 15;

/**
 * Lalamove's webhook (driver assigned, status changed). The body must name our API key and one of our bookings; the booking
 * is then read back from Lalamove, so nothing in the body is trusted. Lalamove's registration check sends an empty or sample
 * body, which gets a plain 200.
 */
export async function POST(request: Request) {
  const config = lalamoveConfig();
  if (!config) return Response.json({ ok: true, ignored: "not set up" });
  let payload: { apiKey?: unknown; data?: { order?: { orderId?: unknown }; orderId?: unknown } } = {};
  try {
    payload = await request.json();
  } catch {
    return Response.json({ ok: true, ignored: "no body" });
  }
  if (payload.apiKey !== undefined && payload.apiKey !== config.apiKey) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const lalamoveOrderId = payload.data?.order?.orderId ?? payload.data?.orderId;
  if (typeof lalamoveOrderId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(lalamoveOrderId)) return Response.json({ ok: true, ignored: "no order id" });

  try {
    const db = getDatabase();
    const outcome = await applyLalamoveEvent(db, createLalamoveClient(config), lalamoveOrderId);
    if (outcome.kind === "updated") {
      scheduleOrdersChanged();
      if (outcome.riderChanged) {
        const orderStore = createOrderStore(db);
        after(() => publishAfterCommit(orderStore.customerIdForOrder(outcome.orderId), { type: "order.updated", orderId: String(outcome.orderId) }, publishCustomerOrderEvent));
      }
    }
    return Response.json({ ok: true, outcome: outcome.kind });
  } catch (error) {
    console.error("Lalamove event could not be applied", error);
    return Response.json({ error: "Try again later." }, { status: 503 });
  }
}
