import { recordJobRun } from "@/lib/audit/record";
import { getDatabase } from "@/lib/db";
import { scheduleStaffSignal } from "@/lib/notifications/staff-signal";
import { createTicketStore } from "@/lib/support/tickets";

export const runtime = "nodejs";

/** Scheduled by GitHub Actions every 15 minutes: sends On hold Tickets whose date has come back to Open. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const returned = await createTicketStore(getDatabase()).returnDueHolds(new Date());
  // CREOMS's open Tickets and Conversations pages refresh on the Staff live feed, never by polling.
  if (returned > 0) scheduleStaffSignal("Ticket");
  await recordJobRun({ id: "return-held-tickets", name: "On-hold Tickets" }, "support_ticket.returned_from_hold", Number(returned) || 0,
    `Returned ${returned} On hold Ticket(s) to Open on their date.`);
  return Response.json({ returned });
}
