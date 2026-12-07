import { z } from "zod";

import { processActor, recordAudit } from "@/lib/audit/record";
import { liveAccountDeletion } from "@/lib/careers/account-deletion-live";
import { verifyHrAtsWebhook } from "@/lib/careers/hr-ats-webhook";

export const runtime = "nodejs";

const body = z.object({ applicantId: z.string().min(1).max(200).optional(), referenceNumber: z.string().min(1).max(100).optional() })
  .refine((value) => Boolean(value.applicantId) !== Boolean(value.referenceNumber), "Send one of applicantId or referenceNumber.");

/**
 * HRMS asks Careers to delete an Applicant's account now (fjdvm/brenraphaels-ecommerce#468, HRMS #633). Signed with the same HMAC as
 * the HR-ATS webhook. Repeat-safe: a second call answers "erased" with nothing left to remove. A held Applicant answers 409,
 * and a failure answers 202 "pending" with the account untouched, for HRMS to retry. HRMS records who asked; this records the deletion.
 */
export async function POST(request: Request) {
  const raw = await request.text();
  let payload: unknown;
  try { payload = verifyHrAtsWebhook(raw, request.headers); } catch { return Response.json({ error: "Invalid signature" }, { status: 401 }); }
  const parsed = body.safeParse(payload);
  if (!parsed.success) return Response.json({ error: "Invalid request" }, { status: 400 });

  try {
    const deletion = liveAccountDeletion();
    const applicantId = parsed.data.applicantId ?? await deletion.applicantForReference(parsed.data.referenceNumber!);
    if (!applicantId) return Response.json({ status: "erased", documents: 0, applicationsKept: 0, alreadyErased: true });
    const result = await deletion.erase(applicantId);
    if (result.status === "held") return Response.json(result, { status: 409 });
    if (result.status === "pending") return Response.json(result, { status: 202 });
    if (!result.alreadyErased) {
      await recordAudit({
        action: "careers_account.deleted_on_request", outcome: "success", actor: processActor("hrms", "HRMS"),
        target: { type: "applicant", id: applicantId, display_name: "Careers account" },
        description: "A Careers account was deleted at HR's request.", metadata: { count: 1, documents: result.documents, applications_kept: result.applicationsKept },
        idempotency_key: `careers_account.deleted_on_request:${applicantId}`,
      });
    }
    return Response.json(result);
  } catch {
    return Response.json({ status: "pending", reason: "unreachable" }, { status: 202 });
  }
}
