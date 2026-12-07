import { UploadRefused } from "./upload-rejection";

/**
 * Why HRMS refused a submitted or replaced Document (409 `error` codes of POST /api/careers/offers/{id}/documents), in the
 * Applicant's words. Nothing HRMS says is shown as it is, and an unknown code is the general retryable failure.
 */
const messages: Record<string, string> = {
  locked: "This document has already been checked, so it can't be replaced now. If HR needs a new file, they'll ask you for it.",
  closed: "This application is closed, so documents can no longer be changed.",
  forfeited: "This offer has ended because the documents weren't submitted in time, so documents can no longer be changed.",
  declined: "You declined this offer, so documents can no longer be changed.",
  withdrawn: "This application was withdrawn, so documents can no longer be changed.",
  draft: "This offer isn't ready for documents yet.",
};

/** A refusal to show, or null when the answer is not one HRMS meant for the Applicant (the caller then says "try again"). */
export function hrmsRefusal(status: number, code: unknown): UploadRefused | null {
  return status === 409 && typeof code === "string" && code in messages ? new UploadRefused(messages[code], false) : null;
}
