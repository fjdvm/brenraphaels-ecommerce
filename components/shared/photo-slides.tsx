import Image from "next/image";

/** A photo in the slideshow: its path under public/ and the object-position class that keeps its subject in frame. */
export type PhotoSlide = { src: string; position: string };

// `.brand-slide` in app/globals.css runs an 18s cycle, 6s per photo. The negative delays start each
// photo partway through the cycle, so one already shows on the first frame. Supports up to three photos.
const DELAYS = ["0s", "-12s", "-6s"] as const;

/** The purple wash laid over the photos so white text on them stays readable. */
export const photoOverlayClass =
  "bg-[linear-gradient(180deg,rgb(54_26_86/0.6)_0%,rgb(54_26_86/0.85)_55%,rgb(31_15_49/0.96)_100%)]";

/** Crossfading photos that fill their positioned parent. Decorative only. */
export function PhotoSlides({
  slides,
  sizes,
  className,
}: {
  slides: readonly PhotoSlide[];
  sizes: string;
  className?: string;
}) {
  return (
    <div aria-hidden="true" className={className}>
      {slides.slice(0, DELAYS.length).map(({ src, position }, index) => (
        <Image
          key={src}
          src={src}
          alt=""
          fill
          preload={index === 0}
          sizes={sizes}
          className={`brand-slide object-cover ${position}`}
          style={{ animationDelay: DELAYS[index] }}
        />
      ))}
    </div>
  );
}
