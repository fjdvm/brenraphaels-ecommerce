import { createHmac, timingSafeEqual } from "node:crypto";

import { requestResumeSuggestions, type ResumeSuggestOutcome } from "./resume-suggest";
import type { ApplicantDocumentStore } from "./documents";
import type { DocumentFiles } from "./document-files";
import type { FileRemoval } from "./file-removal";
import { isResumeContentType } from "./resume-types";
import type { ResumeSuggestionGateway } from "./resume-suggestions";
import { documentFileProblem } from "@/lib/validators/document";

/**
 * Autofill before the Applicant has a saved profile. The résumé goes to file-storage and is read once; it is kept, and becomes a
 * Document when the profile is saved, so it is never uploaded twice. A signed ticket ties the file and its details to the Applicant
 * who uploaded it, so one Applicant can never read, attach or remove another's file.
 */
export type ScannedResume = { fileId: string; name: string; contentType: string; size: number };

const ticketFor = (secret: string, applicantId: string, { fileId, name, contentType, size }: ScannedResume) =>
  createHmac("sha256", secret).update(JSON.stringify([applicantId, fileId, name, contentType, size])).digest("hex");

export function resumeTicketIsValid(secret: string, applicantId: string, resume: ScannedResume, ticket: unknown) {
  if (typeof ticket !== "string" || !secret) return false;
  const expected = Buffer.from(ticketFor(secret, applicantId, resume));
  const given = Buffer.from(ticket);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** The five values the form sends back (the file's details and its ticket), or null when any is missing or malformed. */
export function readScannedResume(input: Record<string, unknown>): (ScannedResume & { ticket: string }) | null {
  const { fileId, name, contentType, size, ticket } = input;
  const bytes = typeof size === "string" ? Number(size) : size;
  if (typeof fileId !== "string" || typeof name !== "string" || typeof contentType !== "string" || typeof ticket !== "string" || typeof bytes !== "number" || !Number.isSafeInteger(bytes) || bytes <= 0) return null;
  return { fileId, name, contentType, size: bytes, ticket };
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
  return { ...pending, ticket: ticketFor(deps.secret, deps.applicantId, { fileId: pending.fileId, name, contentType, size }) };
}

/** Confirms the stored file and reads suggestions from it. The file is kept for the profile. */
export async function scanResume(
  input: Record<string, unknown>,
  deps: { applicantId: string; secret: string; files: Pick<DocumentFiles, "confirm">; gateway: ResumeSuggestionGateway },
): Promise<ResumeSuggestOutcome> {
  const resume = readScannedResume(input);
  if (!resume || !resumeTicketIsValid(deps.secret, deps.applicantId, resume, resume.ticket)) return { ok: false, message: resumeScanRefusal };
  try {
    await deps.files.confirm(resume.fileId);
    return await requestResumeSuggestions(deps.applicantId, { gateway: deps.gateway, resumeFileId: async () => resume.fileId });
  } catch {
    return { ok: false, message: "We couldn't read that résumé. You can fill in your profile yourself." };
  }
}

/** After the profile is saved: the scanned résumé becomes one of the Applicant's Documents. Safe to run twice. */
export async function attachScannedResume(
  input: Record<string, unknown>,
  deps: { applicantId: string; secret: string; store: Pick<ApplicantDocumentStore, "pending" | "markUsable" | "hasFile">; files: Pick<DocumentFiles, "link"> },
): Promise<"attached" | "none" | "refused"> {
  const resume = readScannedResume(input);
  if (!resume) return "none";
  if (!resumeTicketIsValid(deps.secret, deps.applicantId, resume, resume.ticket)) return "refused";
  if (await deps.store.hasFile(deps.applicantId, resume.fileId)) return "attached";
  const { fileId, name, contentType, size } = resume;
  const documentId = await deps.store.pending({ applicantId: deps.applicantId, fileId, name, contentType, size });
  await deps.files.link(fileId, documentId);
  await deps.store.markUsable(documentId, deps.applicantId);
  return "attached";
}

/** The Applicant removed or replaced the résumé before saving: the stored file goes. Only with a valid ticket. */
export async function discardScannedResume(
  input: Record<string, unknown>,
  deps: { applicantId: string; secret: string; removal: FileRemoval },
): Promise<void> {
  const resume = readScannedResume(input);
  if (!resume || !resumeTicketIsValid(deps.secret, deps.applicantId, resume, resume.ticket)) return;
  await deps.removal.remove(resume.fileId).catch(() => undefined);
}
