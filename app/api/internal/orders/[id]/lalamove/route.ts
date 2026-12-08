import { ZodError } from "zod";

import { createLalamoveClient, LalamoveError, lalamoveConfig } from "@/lib/couriers/lalamove";
import { getDatabase } from "@/lib/db";
import { verifyCreomsCredential } from "@/lib/orders/creoms-credential";
import { applyLalamoveEvent, bookLalamove, LalamoveBookingError, lalamoveDetails } from "@/lib/orders/lalamove-booking";
import { scheduleLalamoveEffects } from "@/lib/orders/lalamove-event-effects";
import { textField } from "@/lib/validators/fields";
import { staffAttribution } from "@/lib/validators/staff";

export const runtime = "nodejs";
export const maxDuration = 30;

/** Staff's optional note to the rider, shown under "Note to drivers" in Lalamove. */
const body = staffAttribution.extend({
  note: textField("Note to the rider", { min: 1, max: 200, pattern: /^[^<>]*$/u, patternMessage: "Note to the rider cannot contain angle brackets", rejectInvisible: true }).optional(),
}).strict();

/**
 * CREOMS books a Lalamove rider for a packed Delivery Order. Answers with the booking's share link, which CREOMS then
 * dispatches with as usual. A repeat for an Order with a live booking returns that booking (`replayed`).
 */
export async function POST(request: Request, context: RouteContext<"/api/internal/orders/[id]/lalamove">) {
  if (!verifyCreomsCredential(request.headers)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const orderId = Number((await context.params).id);
  if (!Number.isSafeInteger(orderId) || orderId < 1) return Response.json({ error: "Invalid Order id." }, { status: 400 });
  const config = lalamoveConfig();
  if (!config) return Response.json({ error: "Lalamove booking is not set up. Book in the Lalamove app and paste the link." }, { status: 503 });

  try {
    const { note, ...staff } = body.parse(await request.json());
    const booking = await bookLalamove(getDatabase(), createLalamoveClient(config), orderId, staff, note);
    return Response.json(booking);
  } catch (error) {
    if (error instanceof ZodError) return Response.json({ error: error.issues[0].message }, { status: 400 });
    if (error instanceof SyntaxError) return Response.json({ error: "Invalid JSON body." }, { status: 400 });
    if (error instanceof LalamoveBookingError) return Response.json({ error: error.message }, { status: error.message === "Order was not found." ? 404 : 409 });
    if (error instanceof LalamoveError) {
      console.error("Lalamove refused the booking", error);
      return Response.json({ error: `Lalamove refused the booking: ${error.message}` }, { status: 502 });
    }
    console.error("Lalamove booking failed", error);
    return Response.json({ error: "Lalamove could not be reached. Try again, or book in the Lalamove app and paste the link." }, { status: 503 });
  }
}

/**
 * Read-only: the Order's latest Lalamove booking with Lalamove's live details, for CREOMS's Delivery page. When Lalamove
 * is down or not set up, the saved booking comes back with `live: false`. 404 when the Order was never booked in the app.
 * A failed drop-off or a completion Lalamove reports here is applied as the webhook would.
 */
export async function GET(request: Request, context: RouteContext<"/api/internal/orders/[id]/lalamove">) {
  if (!verifyCreomsCredential(request.headers)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const orderId = Number((await context.params).id);
  if (!Number.isSafeInteger(orderId) || orderId < 1) return Response.json({ error: "Invalid Order id." }, { status: 400 });
  const config = lalamoveConfig();
  try {
    const db = getDatabase();
    const client = config ? createLalamoveClient(config) : null;
    const details = await lalamoveDetails(db, client, orderId);
    if (!details) return Response.json({ error: "This Order has no Lalamove booking." }, { status: 404 });
    // A missed webhook is caught here: whoever opens the delivery first records a failed drop-off or a completed delivery
    // (each once per booking, as the webhook would).
    if (client && details.live && (details.stops.at(-1)?.pod?.status === "FAILED" || details.status === "COMPLETED")) {
      try {
        scheduleLalamoveEffects(db, await applyLalamoveEvent(db, client, details.lalamoveOrderId));
      } catch (error) {
        console.error("Lalamove's failed drop-off could not be recorded; the webhook will try again", error);
      }
    }
    return Response.json(details, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Lalamove details failed", error);
    return Response.json({ error: "The booking could not be read. Try again." }, { status: 503 });
  }
}
