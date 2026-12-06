"use client";

import { Play } from "lucide-react";
import { useState } from "react";

import { PhotoViewer, type PhotoViewerItem } from "@/components/ui/photo-viewer";

/**
 * The photos and video the Customer sent with a Return, as thumbnails that open full size in the viewer.
 * Each address is the owner-only route, which redirects to a short-lived signed URL.
 */
export function ReturnEvidence({ returnId, number, photoFileIds, videoFileId }: {
  returnId: number; number: string; photoFileIds: string[]; videoFileId: string | null;
}) {
  const [viewer, setViewer] = useState<number | null>(null);
  const src = (fileId: string) => `/api/returns/${returnId}/evidence/${encodeURIComponent(fileId)}`;
  const photos = photoFileIds.map((fileId, index) => ({ fileId, alt: `Photo ${index + 1} for refund request ${number}` }));
  if (photos.length === 0 && !videoFileId) return null;

  const items: PhotoViewerItem[] = [
    ...photos.map(({ fileId, alt }, index) => ({
      key: fileId,
      caption: `Photo ${index + 1}`,
      // eslint-disable-next-line @next/next/no-img-element -- the route redirects to a short-lived signed URL
      stage: <img alt={alt} className="max-h-full max-w-full object-contain" src={src(fileId)} />,
      // eslint-disable-next-line @next/next/no-img-element
      thumbnail: <img alt="" className="size-full object-cover" src={src(fileId)} />,
    })),
    ...(videoFileId ? [{
      key: videoFileId,
      caption: "Video",
      stage: <video aria-label={`Video for refund request ${number}`} className="max-h-full max-w-full" controls playsInline preload="metadata" src={src(videoFileId)} />,
      thumbnail: <span className="flex size-full items-center justify-center bg-primary text-white"><Play aria-hidden className="size-4" /></span>,
    }] : []),
  ];

  const tile = "relative flex size-20 shrink-0 items-center justify-center overflow-hidden bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";
  return (
    <section aria-label={`Photos and video for refund request ${number}`} className="flex flex-col gap-2">
      <p className="text-xs tracking-[0.35px] text-muted">Your photos and video</p>
      <div className="flex flex-wrap gap-2">
        {photos.map(({ fileId, alt }, index) => (
          <button aria-label={`Open photo ${index + 1}`} className={`${tile} cursor-zoom-in`} key={fileId} onClick={() => setViewer(index)} type="button">
            {/* eslint-disable-next-line @next/next/no-img-element -- the route redirects to a short-lived signed URL */}
            <img alt={alt} className="size-full object-cover" loading="lazy" src={src(fileId)} />
          </button>
        ))}
        {videoFileId ? (
          <button aria-label="Play video" className={`${tile} bg-primary text-white`} onClick={() => setViewer(photos.length)} type="button">
            <Play aria-hidden className="size-6" />
          </button>
        ) : null}
      </div>
      <PhotoViewer index={viewer} items={items} label={`Refund request ${number} photos and video`} noun="item" onIndexChange={setViewer} />
    </section>
  );
}
