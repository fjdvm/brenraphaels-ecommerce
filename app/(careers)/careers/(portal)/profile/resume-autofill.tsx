"use client";

import { Sparkles } from "lucide-react";
import { useState } from "react";

import { fetchTransport } from "@/lib/careers/upload-transport";
import { compressImage } from "@/lib/careers/compress-image";
import { documentContentType, documentFileProblem, DOCUMENT_ACCEPT, DOCUMENT_MAX_SIZE_MB } from "@/lib/validators/document";
import { Spinner } from "@/components/ui/spinner";
import { prepareResumeUpload, readUploadedResume } from "./resume-scan-action";
import { resumeConsentLine } from "./resume-suggest";
import type { ResumeSuggestionResult } from "./resume-suggest-action";

type Suggestions = Extract<ResumeSuggestionResult, { suggestions: unknown }>["suggestions"];

/**
 * Autofill for a new Applicant: pick a résumé and the form fills in, before any profile is saved. The file is read once and removed;
 * upload it again under Documents after saving if you want it kept on your profile.
 */
export function ResumeAutofill({ onSuggestions }: { onSuggestions: (suggestions: Suggestions) => void }) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string>();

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
      const result = await readUploadedResume({ fileId: upload.fileId, ticket: upload.ticket });
      if ("suggestions" in result) {
        onSuggestions(result.suggestions);
        setMessage("Your details were filled in from your résumé. Please check them before you save.");
      } else setMessage(result.message);
    } catch {
      setMessage("Autofill isn't available right now. You can fill in your profile yourself.");
    } finally {
      setPending(false);
    }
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
      <p className="text-xs leading-normal tracking-[0.35px] text-muted">{resumeConsentLine}</p>
      {message ? <p className="text-sm tracking-[0.35px] text-body" role="status">{message}</p> : null}
    </section>
  );
}
