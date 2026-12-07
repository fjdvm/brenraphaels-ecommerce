import { createLalamoveClient, lalamoveConfig } from "@/lib/couriers/lalamove";
import { getDatabase } from "@/lib/db";
import { verifyCreomsCredential } from "@/lib/orders/creoms-credential";
import { scheduleLalamoveEffects } from "@/lib/orders/lalamove-event-effects";
import { reconcileShopWide } from "@/lib/orders/lalamove-reconcile";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * CREOMS asks this when Staff open the Orders or Delivery page: any Lalamove booking still under way is read back from
 * Lalamove and applied as its webhook would, so a delivery Lalamove completed reaches Completed even when the webhook was
 * missed. At most once a minute; a skipped call answers `skipped`. Never on a timer.
 */
export async function POST(request: Request) {
  if (!verifyCreomsCredential(request.headers)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const config = lalamoveConfig();
  if (!config) return Response.json({ skipped: true, reason: "not set up" });
  try {
    const db = getDatabase();
    const applied = await reconcileShopWide(db, createLalamoveClient(config));
    if (!applied) return Response.json({ skipped: true });
    for (const outcome of applied) scheduleLalamoveEffects(db, outcome);
    return Response.json({ changed: applied.length, delivered: applied.filter((outcome) => outcome.delivered).map((outcome) => outcome.orderId) });
  } catch (error) {
    console.error("Lalamove bookings could not be checked", error);
    return Response.json({ error: "Lalamove bookings could not be checked." }, { status: 503 });
  }
}
