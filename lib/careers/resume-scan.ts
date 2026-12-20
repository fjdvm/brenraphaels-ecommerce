import { createHmac, timingSafeEqual } from "node:crypto";

import { requestResumeSuggestions, type ResumeSuggestOutcome } from "./resume-suggest";
import type { DocumentFiles } from "./document-files";
import type { FileRemoval } from "./file-removal";
import { isResumeContentType } from "./resume-types";
import type { ResumeSuggestionGateway } from "./resume-suggestions";
import { documentFileProblem } from "@/lib/validators/document";

/**
 * Reading a résumé before the Applicant has a saved profile. The file goes to file-storage only to be read once and is removed
 * straight after, so nothing is kept and no profile row is needed. A signed ticket ties the file to the Applicant who asked, so one
 * Applicant can never have another's file read or removed.
 */
const ticketFor = (secret: string, applicantId: string, fileId: string) => createHmac("sha256", secret).update(`${applicantId}:${fileId}`).digest("hex");

export function resumeTicketIsValid(secret: string, applicantId: string, fileId: string, ticket: unknown) {
  if (typeof ticket !== "string" || !secret) return false;
  const expected = Buffer.from(ticketFor(secret, applicantId, fileId));
  const given = Buffer.from(ticket);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export const resumeScanRefusal = "Choose a résumé as a PDF, JPG or PNG.";

/** Checks the file and asks file-storage for an upload address; the ticket comes back with it. */
export async function prepareResumeScan(
  input: { name: unknown; contentType: unknown; size: unknown },
  deps: { applicantId: string; secret: string; files: Pick<DocumentFiles, "prepare"> },
): Promise<{ fileId: string; uploadUrl: string; ticket: string } | { message: string }> {
  const { name, contentType, size } = input;
  if (typeof name !== "string" || typeof contentType !== "string" || typeof size !== "number" || !isResumeContentType(contentType)) return { message: resumeScanRefusal };
  const problem = documentFileProblem({ name, type: contentType, size });
  if (problem) return { message: problem };
  const pending = await deps.files.prepare({ name, contentType, size });
  return { ...pending, ticket: ticketFor(deps.secret, deps.applicantId, pending.fileId) };
}

/** Confirms the stored file, reads suggestions from it, and always removes it afterwards. */
export async function scanResume(
  input: { fileId: unknown; ticket: unknown },
  deps: { applicantId: string; secret: string; files: Pick<DocumentFiles, "confirm">; removal: FileRemoval; gateway: ResumeSuggestionGateway },
): Promise<ResumeSuggestOutcome> {
  const { fileId, ticket } = input;
  if (typeof fileId !== "string" || !resumeTicketIsValid(deps.secret, deps.applicantId, fileId, ticket)) return { ok: false, message: resumeScanRefusal };
  try {
    await deps.files.confirm(fileId);
    return await requestResumeSuggestions(deps.applicantId, { gateway: deps.gateway, resumeFileId: async () => fileId });
  } catch {
    return { ok: false, message: "We couldn't read that résumé. You can fill in your profile yourself." };
  } finally {
    await deps.removal.remove(fileId).catch(() => undefined);
  }
}
