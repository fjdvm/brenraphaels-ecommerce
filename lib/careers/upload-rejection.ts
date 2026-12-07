import { DOCUMENT_FORMATS } from "../validators/document";

/**
 * Why file-storage refused a Careers upload (fjdvm/brenraphaels-file-storage#37), in words written for the Applicant.
 * The code, the signature name and the file name never reach the screen or the logs: only these messages do.
 */
const rejectionMessages: Record<string, string> = {
  "type-mismatch": `That file isn't the kind of file its name says it is. Choose a ${DOCUMENT_FORMATS} file, or save the Document again and retry.`,
  malware: "We couldn't accept that file because it may be unsafe. Please choose a different file.",
  "unsafe-pdf": "We couldn't accept that PDF because it contains something that isn't allowed. Save it again as a plain PDF, or choose a different file.",
  "encrypted-pdf": "That PDF is locked with a password. Remove the password, save it again, and upload the new copy.",
  "unsafe-office-file": "We couldn't accept that file because it contains something that isn't allowed. Please choose a different file.",
  "not-text": "That file doesn't look like a readable Document. Choose a different file.",
  "unreadable-image": "We couldn't read that picture. Try taking the photo again, or save it as a JPG or PNG.",
  "image-too-large": "That picture is too large. Choose a smaller picture, or take the photo again at a lower quality.",
};

export const scannerBusyMessage = "We're still checking files for safety. Please try again in a moment.";
export const uploadRejectedFallback = "We couldn't accept that file. Please choose a different file.";

/** A refusal whose message is safe to show as it is. `retryable` means the same file can simply be sent again. */
export class UploadRefused extends Error {
  readonly retryable: boolean;
  constructor(message: string, retryable: boolean) {
    super(message);
    this.name = "UploadRefused";
    this.retryable = retryable;
  }
}

/** The refusal for a file-storage answer: 422 with a reason, or 503 `scanner-unavailable`. Anything else is not a refusal. */
export function refusalFor(status: number, reason: unknown): UploadRefused | null {
  if (status === 503 && reason === "scanner-unavailable") return new UploadRefused(scannerBusyMessage, true);
  if (status !== 422) return null;
  return new UploadRefused(typeof reason === "string" && reason in rejectionMessages ? rejectionMessages[reason] : uploadRejectedFallback, false);
}

/** What a Server Action returns for a caught error: a refusal keeps its message and says whether to retry; nothing else leaks. */
export function refusalState(error: unknown): { message: string; rejected: boolean } | null {
  return error instanceof UploadRefused ? { message: error.message, rejected: !error.retryable } : null;
}
