import { recordJobRun } from "@/lib/audit/record";
import { getDatabase } from "@/lib/db";
import { retryFailedOrderEmails } from "@/lib/email/retry";
import { sendPendingCustomerNotifications } from "@/lib/notifications/outbox";
import { scheduleStaffSignal } from "@/lib/notifications/staff-signal";
import { createStockReservations } from "@/lib/orders/stock-reservations";
import { reminderSender, remindWaitingRefunds } from "@/lib/refunds/reminders";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * The scheduled job retries Notifications and failed Order emails even when nobody has the storefront open. It also chases
 * refunds waiting for the Customer's account (3 and 7 days, then a Ticket at 14; epic-crms#914) on this same run.
 */
export async function GET(request: Request) {
  const secret = process.env.CUSTOMER_NOTIFICATION_CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const sent = await sendPendingCustomerNotifications(getDatabase());
  let emailsSent = 0;
  try {
    emailsSent = await retryFailedOrderEmails();
  } catch (error) {
    console.error("Order emails will be retried", error);
  }
  let reminders = { reminded: 0, tickets: 0 };
  try {
    const db = getDatabase();
    reminders = await remindWaitingRefunds(db, reminderSender(db));
    if (reminders.tickets > 0) {
      scheduleStaffSignal("Ticket");
      await createStockReservations(db).sendPending();
    }
  } catch (error) {
    console.error("Refund reminders will run again on the next job", error);
  }
  await recordJobRun({ id: "customer-notifications", name: "Customer notifications" }, "customer_notification.sent", (Number(sent) || 0) + emailsSent + reminders.reminded,
    `Delivered ${sent} Customer notification(s), resent ${emailsSent} Order email(s) and sent ${reminders.reminded} refund reminder(s).`,
    { notifications: Number(sent) || 0, emails: emailsSent, refundReminders: reminders.reminded, refundTickets: reminders.tickets });
  return Response.json({ sent, emailsSent, ...reminders });
}
