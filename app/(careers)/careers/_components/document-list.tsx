"use client";

import { FileText, X } from "lucide-react";
import { useState } from "react";

import { cn } from "@/lib/utils";
import { DocumentViewer, documentKind, documentSize, type ViewableDocument } from "./document-viewer";

const kindLabel = { image: "Image", pdf: "PDF", word: "Word", file: "File" } as const;

/** The Applicant's Documents; each row opens in the viewer, and Previous/next moves across this list. */
export function DocumentList({ documents, label = "Documents", note, className, onRemove, canRemove, removing }: {
  documents: ViewableDocument[];
  label?: string;
  note?: string;
  className?: string;
  /** When given, a Remove (X) button sits beside each row that `canRemove` allows. */
  onRemove?: (document: ViewableDocument) => void;
  canRemove?: (document: ViewableDocument) => boolean;
  /** The id of the Document being removed, whose button is disabled meanwhile. */
  removing?: number | string | null;
}) {
  const [index, setIndex] = useState<number | null>(null);
  return (
    <>
      <ul aria-label={label} className={cn("grid gap-3", className)}>
        {documents.map((document, i) => (
          <li key={document.id} className="flex items-stretch gap-2">
            <button
              type="button"
              aria-label={`Open ${document.name}`}
              onClick={() => setIndex(i)}
              className="flex w-full min-w-0 items-center gap-3.5 border border-line px-5 py-4 text-left transition-colors hover:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-lavender text-primary">
                <FileText className="size-[18px]" strokeWidth={1.5} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium tracking-[0.35px] text-ink">{document.name}</span>
                <span className="block text-xs tracking-[0.35px] text-muted">
                  {kindLabel[documentKind(document)]} · {documentSize(document.size)}{note ? ` · ${note}` : ""}
                </span>
              </span>
            </button>
            {onRemove && (canRemove?.(document) ?? true) ? (
              <button
                type="button"
                aria-label={`Remove ${document.name}`}
                title="Remove"
                disabled={removing === document.id}
                onClick={() => onRemove(document)}
                className="flex size-10 shrink-0 self-center items-center justify-center rounded-full text-muted transition-colors hover:bg-lavender hover:text-red-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50"
              >
                <X aria-hidden className="size-[18px]" strokeWidth={1.5} />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <DocumentViewer documents={documents} index={index} onIndexChange={setIndex} />
    </>
  );
}
