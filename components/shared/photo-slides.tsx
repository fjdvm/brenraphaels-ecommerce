import Image from "next/image";

/** A photo in the slideshow: its path under public/ and the object-position class that keeps its subject in frame. */
export type PhotoSlide = { src: string; position: string };

// The keyframes in app/globals.css fix the photo count: "fade" cycles up to three photos (18s),
// "slide" exactly four (24s).
const MAX_FADE_SLIDES = 3;
const CAROUSEL_SLIDES = 4;

// `.brand-slide`: the negative delays start each photo partway through the cycle, so one already
// shows on the first frame.
const FADE_DELAYS = ["0s", "-12s", "-6s"] as const;

/** The purple wash laid over the photos so white text on them stays readable. */
export const photoOverlayClass =
  "bg-[linear-gradient(180deg,rgb(54_26_86/0.6)_0%,rgb(54_26_86/0.85)_55%,rgb(31_15_49/0.96)_100%)]";

/**
 * Photos that cycle on their own inside their positioned parent: "fade" crossfades them in place,
 * "slide" moves them left like a carousel. Decorative only.
 */
export function PhotoSlides({
  slides,
  sizes,
  className,
  effect = "fade",
}: {
  slides: readonly PhotoSlide[];
  sizes: string;
  className?: string;
  effect?: "fade" | "slide";
}) {
  if (effect === "slide") {
    // The track holds the four photos plus a copy of the first, so the loop back to the start is seamless.
    const shown = slides.slice(0, CAROUSEL_SLIDES);
    const track = [...shown, shown[0]];
    return (
      <div aria-hidden="true" className={`overflow-hidden ${className ?? ""}`}>
        <div className="photo-carousel-track flex h-full w-[500%]">
          {track.map(({ src, position }, index) => (
            <div key={`${src}-${index}`} className="relative h-full w-1/5">
              <Image
                src={src}
                alt=""
                fill
                preload={index === 0}
                sizes={sizes}
                className={`object-cover ${position}`}
              />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div aria-hidden="true" className={className}>
      {slides.slice(0, MAX_FADE_SLIDES).map(({ src, position }, index) => (
        <Image
          key={src}
          src={src}
          alt=""
          fill
          preload={index === 0}
          sizes={sizes}
          className={`brand-slide object-cover ${position}`}
          style={{ animationDelay: FADE_DELAYS[index] }}
        />
      ))}
    </div>
  );
}
