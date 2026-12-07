/** The kinds of file a résumé comes in. HRMS reads exactly these (HRMS resume-prefill), so the button appears only when one is on file. */
export const RESUME_CONTENT_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;

export const isResumeContentType = (contentType: string) => (RESUME_CONTENT_TYPES as readonly string[]).includes(contentType);
