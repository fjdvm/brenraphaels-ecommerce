"use client";

import { useState } from "react";

import { PhotoSlides } from "@/components/shared/photo-slides";
import { PhotoViewer, type PhotoViewerItem } from "@/components/ui/photo-viewer";
import { cn } from "@/lib/utils";

// The hero carousel slides through these team photos (`.photo-carousel-track` in app/globals.css: CSS only, no timer).
const features = [
  { src: "/images/careers/team.jpg", width: 1290, height: 714, caption: "Team in purple shirts at the kitchen", alt: "The Bren Raphael's team in purple shirts, holding jars of ube jam in the kitchen", position: "object-[55%_center]" },
  { src: "/images/careers/booth-united-ube.webp", width: 1200, height: 1600, caption: "Team at the United Ube PH booth", alt: "The Bren Raphael's team at the United Ube PH trade fair booth, beside a rack of jars and fresh purple yam", position: "object-[center_40%]" },
  { src: "/images/careers/booth-tatak-pinoy.webp", width: 1200, height: 1373, caption: "Team at the Tatak Pinoy booth", alt: "The Bren Raphael's team in purple shirts at the green Tatak Pinoy booth", position: "object-[center_65%]" },
  { src: "/images/careers/booth-philippine-exporters.webp", width: 1200, height: 1600, caption: "At the Philippine Exporters' trade expo booth", alt: "A Bren Raphael's team member beside the brand's booth at the Philippine Exporters' Trade Exposition, its shelves stocked with ube jam and halaya", position: "object-[center_55%]" },
];

const photos: PhotoViewerItem[] = features;

const openerClass =
  "relative block w-full cursor-zoom-in overflow-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

/** The hero's image block: an automatic carousel of team photos that fills the hero's height; a click opens the photo viewer. */
export function HeroImages() {
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  return (
    <>
      <button
        type="button"
        aria-label="View photos of the team"
        onClick={() => setOpenIndex(0)}
        className={cn(openerClass, "aspect-[16/10] lg:aspect-auto lg:h-full lg:min-h-[480px]")}
      >
        <PhotoSlides
          slides={features.map(({ src, position }) => ({ src, position }))}
          sizes="(min-width: 1024px) 650px, 100vw"
          className="absolute inset-0"
          effect="slide"
        />
      </button>
      <PhotoViewer label="Life at Bren Raphael's photos" items={photos} index={openIndex} onIndexChange={setOpenIndex} />
    </>
  );
}
