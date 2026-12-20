"use client";

import { Upload } from "lucide-react";
import { useState, type DragEvent } from "react";

import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { DOCUMENT_ACCEPT, DOCUMENT_MAX_SIZE_MB } from "@/lib/validators/document";
import { RequiredMark, fieldProps } from "@/app/(careers)/careers/_components/field";
import { DocumentList } from "../../_components/document-list";
import { removeApplicantDocumentUpload } from "./actions";
import { submitApplicantDocument } from "./document-upload";

type Document = { id: number; name: string; contentType: string; size: number };
const cardClass = "flex flex-col gap-5 border border-line bg-white px-5 py-6 sm:p-10";
const cardTitleClass = "font-serif text-lg leading-[1.35] text-primary sm:text-[22px] sm:leading-[1.3]";

export function ProfileDocuments({ profileSaved, documents, documentIdsInApplications = [] }: { profileSaved: boolean; documents: Document[]; documentIdsInApplications?: number[] }) {
  const [message, setMessage] = useState<string>();
  const [pending, setPending] = useState(false);
  const [removing, setRemoving] = useState<number | null>(null);

  /** A wrong upload can be taken back before it is used; one a sent Application lists keeps no Remove button. */
  async function remove(document: Document) {
    if (removing !== null || !window.confirm(`Remove ${document.name}?`)) return;
    setRemoving(document.id);
    setMessage(undefined);
    try {
      setMessage((await removeApplicantDocumentUpload(document.id)).message);
    } catch {
      setMessage("We couldn't remove that Document. Try again.");
    } finally {
      setRemoving(null);
    }
  }

  /** Server steps and the direct PUT to file-storage; only a confirmed Document is claimed as uploaded. */
  async function upload(file: File) {
    if (file.size === 0) return setMessage("Choose a file to upload.");
    setPending(true);
    setMessage(undefined);
    try {
      const form = new FormData();
      form.set("document", file);
      setMessage((await submitApplicantDocument({}, form)).message);
    } catch {
      setMessage("We couldn't upload that Document. Try again.");
    } finally {
      setPending(false);
    }
  }

  function drop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    const file = event.dataTransfer.files[0];
    if (file && profileSaved && !pending) void upload(file);
  }

  return (
    <section className={cn(cardClass, "gap-4")}>
      <h2 className={cardTitleClass}>Documents<RequiredMark /></h2>
      {documents.length > 0 ? (
        <DocumentList documents={documents} className="gap-4" onRemove={(document) => void remove(document)} canRemove={(document) => !documentIdsInApplications.includes(document.id)} removing={removing} />
      ) : null}
      <form noValidate onSubmit={(event) => event.preventDefault()}>
        <label
          onDragOver={(event) => event.preventDefault()}
          onDrop={drop}
          className={cn(
            "flex items-center gap-4 border border-dashed border-primary bg-lavender-soft p-6 focus-within:ring-2 focus-within:ring-ring",
            profileSaved && !pending ? "cursor-pointer" : "cursor-not-allowed opacity-60",
          )}
        >
          <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-full bg-white text-primary">
            {pending ? <Spinner className="size-5" /> : <Upload className="size-5" strokeWidth={1.5} />}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium tracking-[0.35px] text-primary">
              {pending ? "Uploading…" : "Drop a file or browse"}
            </span>
            <span className="block text-xs tracking-[0.35px] text-muted">
              {profileSaved ? `PDF, JPG or PNG · up to ${DOCUMENT_MAX_SIZE_MB} MB` : "Save your profile first, then upload your documents."}
            </span>
          </span>
          <input
            {...fieldProps("document")}
            required
            name="document"
            type="file"
            accept={DOCUMENT_ACCEPT}
            disabled={!profileSaved || pending}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void upload(file);
            }}
            className="sr-only"
          />
        </label>
      </form>
      {message ? <p className="text-sm tracking-[0.35px] text-body" role="status">{message}</p> : null}
    </section>
  );
}
