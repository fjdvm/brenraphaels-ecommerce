"use server";
import { careersSession } from "@/lib/careers/auth";
import { gatewayDocumentFiles } from "@/lib/careers/document-files";
import { gatewayFileRemoval } from "@/lib/careers/file-removal";
import { discardScannedResume, prepareResumeScan, scanResume } from "@/lib/careers/resume-scan";
import { createHrmsResumeSuggestionGateway } from "@/lib/careers/resume-suggestions";
import type { ResumeSuggestionResult } from "./resume-suggest-action";

const secret = () => process.env.API_GATEWAY_CALLER_KEY ?? "";

/** Step 1 for an Applicant who has not saved a profile yet: an upload address for the résumé, valid for this Applicant only. */
export async function prepareResumeUpload(input: { name: unknown; contentType: unknown; size: unknown }): Promise<{ fileId: string; uploadUrl: string; ticket: string } | { message: string }> {
  const identity = await careersSession();
  if (!identity) return { message: "Please sign in to autofill from your résumé." };
  if (!process.env.API_GATEWAY_URL || !secret()) return { message: "Autofill isn't available right now. You can fill in your profile yourself." };
  try {
    return await prepareResumeScan(input ?? {}, { applicantId: identity.userId, secret: secret(), files: gatewayDocumentFiles() });
  } catch (error) {
    return { message: error instanceof Error ? error.message : "We couldn't upload that résumé. Try again." };
  }
}

/** Step 2: reads the uploaded résumé and returns suggestions. The file is kept for the profile; if nothing could be read it is removed. */
export async function readUploadedResume(input: Record<string, unknown>): Promise<ResumeSuggestionResult> {
  const identity = await careersSession();
  if (!identity) return { message: "Please sign in to autofill from your résumé." };
  const deps = { applicantId: identity.userId, secret: secret() };
  const outcome = await scanResume(input ?? {}, { ...deps, files: gatewayDocumentFiles(), gateway: createHrmsResumeSuggestionGateway() });
  if (outcome.ok) return { suggestions: outcome.suggestions };
  await discardScannedResume(input ?? {}, { ...deps, removal: gatewayFileRemoval() });
  return { message: outcome.message };
}

/** The Applicant removed or replaced the attached résumé before saving. */
export async function discardPendingResume(input: Record<string, unknown>): Promise<void> {
  const identity = await careersSession();
  if (!identity) return;
  await discardScannedResume(input ?? {}, { applicantId: identity.userId, secret: secret(), removal: gatewayFileRemoval() });
}
