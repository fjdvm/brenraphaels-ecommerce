import { trackLoading } from "@/lib/loading-bar/store";
import { putWithProgress } from "@/lib/loading-bar/upload";

import type { RefundDestinationValues } from "./refund-destination";
import type { PreferredResolution, ReturnReason } from "./return-form";

type Evidence = File;
export type ReturnSubmission = {
  orderId: number;
  orderLineIds: number[];
  reason: ReturnReason;
  note: string;
  preferredResolution: PreferredResolution;
  /** The lot code printed on each chosen item's label, by Order line. */
  lotCodes: Record<number, string>;
  expiryDate: string;
  /** Sent only for a refund, and only once the Customer confirmed it. */
  refundDestination?: RefundDestinationValues & { confirmed: boolean };
  photos: Evidence[];
  video: Evidence | null;
};

export type ReturnResult = { ok: true; number: string } | { ok: false; message: string };

const failed = "We couldn't send your refund request. Please check your connection and try again.";

async function readError(response: Response) {
  const body = await response.json().catch(() => null);
  return typeof body?.error === "string" ? body.error : failed;
}

async function postJson(send: typeof fetch, url: string, body: unknown) {
  return send(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

/** Sends one file to its signed storage address. The default reports real progress to the top loading bar. */
export type PutFile = typeof putWithProgress;

/**
 * Uploads each file straight to storage, then submits the Return with the signed upload tokens.
 * The top loading bar stays on throughout and follows the real bytes sent across all the files.
 */
export function submitReturn(submission: ReturnSubmission, send: typeof fetch = fetch, put: PutFile = putWithProgress): Promise<ReturnResult> {
  return trackLoading(sendReturn(submission, send, put));
}

async function sendReturn(submission: ReturnSubmission, send: typeof fetch, put: PutFile): Promise<ReturnResult> {
  const files = [...submission.photos, ...(submission.video ? [submission.video] : [])];
  const total = files.reduce((sum, file) => sum + file.size, 0);
  let sent = 0;
  try {
    const tokens = async (file: Evidence, role: "photo" | "video") => {
      const prepared = await postJson(send, `/api/orders/${submission.orderId}/returns/uploads`,
        { role, contentType: file.type, size: file.size });
      if (!prepared.ok) throw new Error(await readError(prepared));
      const { uploadUrl, uploadToken } = await prepared.json();
      const stored = await put(uploadUrl, file, { contentType: file.type, share: { before: sent, total } });
      if (!stored.ok) throw new Error("A file could not be uploaded. Please try again.");
      sent += file.size;
      return uploadToken as string;
    };
    const photoUploadTokens = [];
    for (const photo of submission.photos) photoUploadTokens.push(await tokens(photo, "photo"));
    const videoUploadToken = submission.video ? await tokens(submission.video, "video") : undefined;
    const response = await postJson(send, `/api/orders/${submission.orderId}/returns`, {
      orderLineIds: submission.orderLineIds, reason: submission.reason, note: submission.note,
      lotCodes: submission.orderLineIds.map((orderLineId) => ({ orderLineId, lotCode: (submission.lotCodes[orderLineId] ?? "").trim() })),
      expiryDate: submission.expiryDate,
      preferredResolution: submission.preferredResolution, photoUploadTokens,
      ...(submission.refundDestination ? { refundDestination: submission.refundDestination } : {}), ...(videoUploadToken ? { videoUploadToken } : {}),
    });
    if (!response.ok) return { ok: false, message: await readError(response) };
    return { ok: true, number: (await response.json()).number };
  } catch (error) {
    return { ok: false, message: error instanceof Error && error.message !== "Failed to fetch" && !(error instanceof TypeError) ? error.message : failed };
  }
}

export async function cancelReturn(returnId: number, send: typeof fetch = fetch): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const response = await postJson(send, `/api/returns/${returnId}/cancel`, {});
    return response.ok ? { ok: true } : { ok: false, message: await readError(response) };
  } catch {
    return { ok: false, message: "We couldn't cancel this refund request. Please try again." };
  }
}
