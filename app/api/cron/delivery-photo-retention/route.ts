import { recordJobRun } from "@/lib/audit/record";
import { getDatabase } from "@/lib/db";
import { createDeliveryPhotoRetentionStore } from "@/lib/orders/delivery-photo-retention";

export const runtime = "nodejs";

/** Called by the daily GitHub Actions schedule with CRON_SECRET. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const result = await createDeliveryPhotoRetentionStore(getDatabase()).removeDue(new Date());
  const removed = Object.entries(result).filter(([key]) => key !== "failed").reduce((sum, [, value]) => sum + (typeof value === "number" ? value : 0), 0);
  await recordJobRun({ id: "delivery-photo-retention", name: "Delivery photo retention" }, "delivery_photo.purged", removed + result.failed,
    `Removed ${removed} Delivery photo(s) past the retention period${result.failed ? `; ${result.failed} could not be removed` : ""}.`, { failed: result.failed });
  return Response.json(result, { status: result.failed > 0 ? 500 : 200 });
}
