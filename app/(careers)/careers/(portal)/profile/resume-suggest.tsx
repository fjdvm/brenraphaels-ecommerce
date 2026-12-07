"use client";

import { Sparkles } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { isResumeContentType } from "@/lib/careers/resume-types";
import { suggestFromResume, type ResumeSuggestionResult } from "./resume-suggest-action";

export const resumeConsentLine = "Your résumé text is sent to an AI provider only to suggest these fields. Bren Raphael's does not keep it beyond the file.";
export const suggestedTag = "Suggested from your résumé";

/** The tag on a suggested entry. Plain text, so it is read out as well as seen. */
export function SuggestedTag() {
  return <p className="w-fit bg-lavender px-2.5 py-1 text-xs font-medium tracking-[0.35px] text-primary">{suggestedTag}</p>;
}

/**
 * Suggest from my résumé: only once the profile is saved and a résumé (PDF, JPG or PNG) is on file. Pressing it asks the server for
 * suggestions; the parent merges them into the form. A failure leaves the form as it is with one plain line.
 */
export function ResumeSuggest({ profileSaved, documents, hasSuggestions, onSuggestions, onDiscard }: {
  profileSaved: boolean;
  documents: Array<{ contentType: string }>;
  hasSuggestions: boolean;
  onSuggestions: (result: Extract<ResumeSuggestionResult, { suggestions: unknown }>["suggestions"]) => void;
  onDiscard: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string>();
  if (!profileSaved || !documents.some((document) => isResumeContentType(document.contentType))) return null;

  async function ask() {
    setPending(true);
    setMessage(undefined);
    try {
      const result = await suggestFromResume();
      if ("suggestions" in result) onSuggestions(result.suggestions);
      else setMessage(result.message);
    } catch {
      setMessage("Suggestions aren't available right now. You can fill in your profile yourself.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="flex flex-col gap-3 border border-line bg-lavender-soft px-5 py-5 sm:px-10">
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="pill-outline" size="pill-sm" onClick={ask} disabled={pending} aria-busy={pending}>
          <Sparkles aria-hidden className="size-4" />
          {pending ? "Reading your résumé…" : "Suggest from my résumé"}
        </Button>
        {hasSuggestions ? (
          <button type="button" onClick={onDiscard} className="text-sm font-medium tracking-[0.35px] text-primary underline underline-offset-2">
            Discard suggestions
          </button>
        ) : null}
      </div>
      <p className="text-xs leading-normal tracking-[0.35px] text-muted">{resumeConsentLine}</p>
      {message ? <p className="text-sm tracking-[0.35px] text-body" role="status">{message}</p> : null}
    </section>
  );
}
