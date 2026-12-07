import { hasSuggestions, type ResumeSuggestionGateway, type ResumeSuggestions } from "./resume-suggestions";

export const suggestionsUnavailableMessage = "Suggestions aren't available right now. You can fill in your profile yourself.";
export const nothingToSuggestMessage = "We didn't find anything in your résumé to suggest. You can fill in your profile yourself.";

export type ResumeSuggestOutcome = { ok: true; suggestions: ResumeSuggestions } | { ok: false; message: string };

/**
 * Asks for suggestions from the Applicant's newest résumé. Slow, unreachable, off, over a limit or failing all give one plain line and
 * leave the form as it is. Only the outcome is logged: never the résumé, the reply or the file id.
 */
export async function requestResumeSuggestions(
  applicantId: string,
  deps: { gateway: ResumeSuggestionGateway; resumeFileId: (applicantId: string) => Promise<string | null> },
): Promise<ResumeSuggestOutcome> {
  try {
    const fileId = await deps.resumeFileId(applicantId);
    if (!fileId) return { ok: false, message: "Upload a résumé first, then ask for suggestions." };
    const suggestions = await deps.gateway.suggest({ applicantId, fileId });
    return hasSuggestions(suggestions) ? { ok: true, suggestions } : { ok: false, message: nothingToSuggestMessage };
  } catch (error) {
    console.error("Résumé suggestions unavailable:", error instanceof Error ? error.message : "failed");
    return { ok: false, message: suggestionsUnavailableMessage };
  }
}
