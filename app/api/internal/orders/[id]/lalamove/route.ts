import { ZodError } from "zod";

import { createLalamoveClient, LalamoveError, lalamoveConfig } from "@/lib/couriers/lalamove";
import { getDatabase } from "@/lib/db";
import { verifyCreomsCredential } from "@/lib/orders/creoms-credential";
import { bookLalamove, LalamoveBookingError } from "@/lib/orders/lalamove-booking";
import { staffAttribution } from "@/lib/validators/staff";

export const runtime = "nodejs";
export const maxDuration = 30;

const body = staffAttribution.strict();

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
    const staff = body.parse(await request.json());
    const booking = await bookLalamove(getDatabase(), createLalamoveClient(config), orderId, staff);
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
