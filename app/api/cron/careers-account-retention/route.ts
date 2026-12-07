import { recordJobRun } from "@/lib/audit/record";
import { liveAccountDeletion } from "@/lib/careers/account-deletion-live";

export const runtime = "nodejs";

/** Called by the daily GitHub Actions schedule with CRON_SECRET. Deletes Careers accounts with no Application for the retention period. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  let result;
  try {
    result = await liveAccountDeletion().runDormant();
  } catch {
    return Response.json({ error: "Careers is unreachable" }, { status: 503 });
  }
  await recordJobRun({ id: "careers-account-retention", name: "Careers account retention" }, "careers_account.purged", result.deleted,
    `Deleted ${result.deleted} dormant Careers account(s)${result.pending ? `; ${result.pending} could not be finished and will be retried` : ""}.`,
    { documents: result.documents, held: result.held, pending: result.pending });
  return Response.json(result, { status: result.pending > 0 ? 500 : 200 });
}
