import { recordJobRun } from "@/lib/audit/record";
import { getDatabase } from "@/lib/db";
import { loadDeliveryEmailBooking, sendDeliveryEmail } from "@/lib/email/delivery-emails";
import { sendOnceAndRecord } from "@/lib/email/outcomes";
import { scheduleStaffSignal } from "@/lib/notifications/staff-signal";
import { loadLateLimits, markLateDeliveries } from "@/lib/orders/lalamove-late";
import { createOrderStore } from "@/lib/orders/orders";

export const runtime = "nodejs";

/**
 * Scheduled by GitHub Actions every 5 minutes (epic-crms#920): marks Lalamove deliveries late, once per delivery, with the
 * two limits a Manager sets in CREOMS's Automatic checks. Each late delivery emails the Customer one Delayed email, and
 * CREOMS is signalled to alert and email the team. A failed send is kept for the email retry job.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const db = getDatabase();
  const late = await markLateDeliveries(db, await loadLateLimits(db));
  const orderStore = createOrderStore(db);
  for (const delivery of late) {
    try {
      const [booking, recipient] = await Promise.all([loadDeliveryEmailBooking(db, delivery.bookingId), orderStore.customerEmailForOrder(delivery.orderId)]);
      if (!booking || !recipient) continue;
      await sendOnceAndRecord(delivery.orderId, "delivery-delayed", (email) => sendDeliveryEmail("delivery-delayed", recipient, booking, email), db, delivery.bookingId);
    } catch (error) {
      console.error(`The Delayed email for Order #${delivery.orderId} outcome could not be recorded`, error);
    }
  }
  if (late.length > 0) scheduleStaffSignal("Delivery");
  await recordJobRun({ id: "lalamove-late", name: "Late Lalamove deliveries" }, "delivery.status_changed", late.length,
    `Marked ${late.length} Lalamove delivery(ies) late.`, { orders: late.map((delivery) => delivery.orderId) });
  return Response.json({ late: late.length });
}
