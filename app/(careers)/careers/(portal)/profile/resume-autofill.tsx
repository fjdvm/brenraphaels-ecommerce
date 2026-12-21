"use client";

import { Sparkles } from "lucide-react";
import { useState } from "react";

import { fetchTransport } from "@/lib/careers/upload-transport";
import { compressImage } from "@/lib/careers/compress-image";
import { documentContentType, documentFileProblem, DOCUMENT_ACCEPT, DOCUMENT_MAX_SIZE_MB } from "@/lib/validators/document";
import { Spinner } from "@/components/ui/spinner";
import { discardPendingResume, prepareResumeUpload, readUploadedResume } from "./resume-scan-action";
import { resumeConsentLine } from "./resume-suggest";
import type { ResumeSuggestionResult } from "./resume-suggest-action";

type Suggestions = Extract<ResumeSuggestionResult, { suggestions: unknown }>["suggestions"];

/** The résumé used for autofill, with the signed ticket the server checks when the profile is saved. */
type Attached = { fileId: string; name: string; contentType: string; size: number; ticket: string };

/**
 * Autofill for a new Applicant: pick a résumé and the form fills in, before any profile is saved. The same file is then saved under
 * Documents together with the profile (the hidden fields below belong to the profile form), so it is never uploaded twice.
 */
export function ResumeAutofill({ onSuggestions }: { onSuggestions: (suggestions: Suggestions) => void }) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string>();
  const [attached, setAttached] = useState<Attached>();

  async function run(chosen: File) {
    setPending(true);
    setMessage(undefined);
    try {
      const contentType = documentContentType(chosen);
      const typed = chosen.type === contentType ? chosen : new File([chosen], chosen.name, { type: contentType });
      const problem = documentFileProblem(typed);
      if (problem) return setMessage(problem);
      const file = await compressImage(typed);
      const upload = await prepareResumeUpload({ name: file.name, contentType: file.type, size: file.size });
      if ("message" in upload) return setMessage(upload.message);
      await fetchTransport(upload.uploadUrl, file, {});
      const next: Attached = { fileId: upload.fileId, name: file.name, contentType: file.type, size: file.size, ticket: upload.ticket };
      const result = await readUploadedResume(next);
      if ("suggestions" in result) {
        // A second résumé replaces the first, which is removed from storage.
        if (attached) void discardPendingResume(attached);
        setAttached(next);
        onSuggestions(result.suggestions);
        setMessage("Your details were filled in from your résumé and it will be saved under Documents with your profile. Please check them before you save.");
      } else setMessage(result.message);
    } catch {
      setMessage("Autofill isn't available right now. You can fill in your profile yourself.");
    } finally {
      setPending(false);
    }
  }

  function remove() {
    if (attached) void discardPendingResume(attached);
    setAttached(undefined);
    setMessage("Résumé removed. Your filled-in details are unchanged.");
  }

  return (
    <section className="flex flex-col gap-3 border border-line bg-lavender-soft px-5 py-5 sm:px-10">
      <label className={`flex items-center gap-4 ${pending ? "cursor-wait opacity-70" : "cursor-pointer"} focus-within:ring-2 focus-within:ring-ring`}>
        <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-full bg-white text-primary">{pending ? <Spinner className="size-5" /> : <Sparkles className="size-5" />}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium tracking-[0.35px] text-primary">{pending ? "Reading your résumé…" : "Autofill from my résumé"}</span>
          <span className="block text-xs tracking-[0.35px] text-muted">PDF, JPG or PNG · up to {DOCUMENT_MAX_SIZE_MB} MB</span>
        </span>
        <input type="file" accept={DOCUMENT_ACCEPT} disabled={pending} className="sr-only" aria-label="Choose your résumé to autofill your profile" onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) void run(file); }} />
      </label>
      {attached ? (
        <>
          {/* These belong to the profile form, so Save profile sends them and the résumé becomes a Document. */}
          <input type="hidden" form="applicant-profile-form" name="resumeFileId" value={attached.fileId} />
          <input type="hidden" form="applicant-profile-form" name="resumeName" value={attached.name} />
          <input type="hidden" form="applicant-profile-form" name="resumeContentType" value={attached.contentType} />
          <input type="hidden" form="applicant-profile-form" name="resumeSize" value={attached.size} />
          <input type="hidden" form="applicant-profile-form" name="resumeTicket" value={attached.ticket} />
          <p className="flex flex-wrap items-center gap-3 text-sm tracking-[0.35px] text-primary">
            Résumé attached: {attached.name}
            <button type="button" onClick={remove} className="font-medium underline underline-offset-2">Remove</button>
          </p>
        </>
      ) : null}
      <p className="text-xs leading-normal tracking-[0.35px] text-muted">{resumeConsentLine}</p>
      {message ? <p className="text-sm tracking-[0.35px] text-body" role="status">{message}</p> : null}
    </section>
  );
}
