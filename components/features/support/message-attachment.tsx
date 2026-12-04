"use client";

import { FileText, Loader2 } from "lucide-react";
import { useState } from "react";

import { cn } from "@/lib/utils";

export type AttachmentKind = "image" | "video" | "file";

/**
 * A Message's attachment. The thread is not told the file's type, so it is tried as an image first, then
 * as a video, and anything the browser cannot show inline (a PDF, for one) becomes a link that opens it in
 * a new tab. A spinner covers it while it loads, and while a Message the Customer just sent is uploading.
 */
export function MessageAttachment({
  src,
  alt,
  pending = false,
  mine,
  onOpenImage,
  onKind,
}: {
  src: string;
  alt: string;
  /** The Message is still on its way: the file is uploading. */
  pending?: boolean;
  /** Sent by the Customer, so it sits on the solid purple bubble. */
  mine: boolean;
  onOpenImage: () => void;
  /** Told once the attachment turns out not to be an image, so the photo viewer can skip it. */
  onKind?: (kind: AttachmentKind) => void;
}) {
  const [kind, setKind] = useState<AttachmentKind>("image");
  const [loading, setLoading] = useState(true);

  const become = (next: AttachmentKind) => {
    setKind(next);
    setLoading(next === "video");
    onKind?.(next);
  };

  const spinner =
    pending || loading ? (
      <span
        className="absolute inset-0 flex items-center justify-center bg-black/25"
        role="status"
      >
        <Loader2 aria-hidden className="size-6 animate-spin text-white" />
        <span className="sr-only">{pending ? "Uploading…" : "Loading attachment…"}</span>
      </span>
    ) : null;

  if (kind === "file")
    return (
      <a
        className={cn(
          "flex items-center gap-2 border px-3 py-2 text-sm font-medium",
          mine ? "border-white/40 text-white" : "border-line bg-white text-primary",
        )}
        href={src}
        rel="noopener noreferrer"
        target="_blank"
      >
        <FileText aria-hidden className="size-4 shrink-0" />
        Open attachment
      </a>
    );

  if (kind === "video")
    return (
      <span className="relative block">
        <video
          aria-label={alt}
          className="max-h-80 max-w-full"
          controls
          onError={() => become("file")}
          onLoadedMetadata={() => setLoading(false)}
          preload="metadata"
          src={src}
        />
        {spinner}
      </span>
    );

  return (
    <button
      aria-label="View image full size"
      className="relative block min-h-12 min-w-12 cursor-zoom-in focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      onClick={onOpenImage}
      type="button"
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- streamed from an authenticated route or a local preview, not optimizable */}
      <img
        alt={alt}
        className="max-h-80"
        onError={() => become("video")}
        onLoad={() => setLoading(false)}
        src={src}
      />
      {spinner}
    </button>
  );
}
