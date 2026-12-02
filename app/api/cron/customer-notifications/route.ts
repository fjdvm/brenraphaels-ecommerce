import { recordJobRun } from "@/lib/audit/record";
import { getDatabase } from "@/lib/db";
import { retryFailedOrderEmails } from "@/lib/email/retry";
import { sendPendingCustomerNotifications } from "@/lib/notifications/outbox";

export const runtime = "nodejs";
export const maxDuration = 60;

/** The scheduled job retries Notifications and failed Order emails even when nobody has the storefront open. */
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
  await recordJobRun({ id: "customer-notifications", name: "Customer notifications" }, "customer_notification.sent", (Number(sent) || 0) + emailsSent,
    `Delivered ${sent} Customer notification(s) and resent ${emailsSent} Order email(s).`, { notifications: Number(sent) || 0, emails: emailsSent });
  return Response.json({ sent, emailsSent });
}
