"use server";
import { careersSession } from "@/lib/careers/auth";
import { gatewayDocumentFiles } from "@/lib/careers/document-files";
import { gatewayFileRemoval } from "@/lib/careers/file-removal";
import { prepareResumeScan, scanResume } from "@/lib/careers/resume-scan";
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

/** Step 2: reads the uploaded résumé once and returns suggestions; the file is removed afterwards and the profile is not touched. */
export async function readUploadedResume(input: { fileId: unknown; ticket: unknown }): Promise<ResumeSuggestionResult> {
  const identity = await careersSession();
  if (!identity) return { message: "Please sign in to autofill from your résumé." };
  const outcome = await scanResume(input ?? {}, { applicantId: identity.userId, secret: secret(), files: gatewayDocumentFiles(), removal: gatewayFileRemoval(), gateway: createHrmsResumeSuggestionGateway() });
  return outcome.ok ? { suggestions: outcome.suggestions } : { message: outcome.message };
}
