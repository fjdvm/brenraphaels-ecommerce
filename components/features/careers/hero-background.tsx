import { PhotoSlides, photoOverlayClass, type PhotoSlide } from "@/components/shared/photo-slides";

// The hero's background carousel slides through these team photos (`.photo-carousel-track` in app/globals.css: CSS only, no timer).
const slides: PhotoSlide[] = [
  { src: "/images/careers/team.jpg", position: "object-[55%_center]" },
  { src: "/images/careers/booth-united-ube.webp", position: "object-[center_40%]" },
  { src: "/images/careers/booth-tatak-pinoy.webp", position: "object-[center_65%]" },
  { src: "/images/careers/booth-philippine-exporters.webp", position: "object-[center_55%]" },
];

/**
 * The Careers hero's full-bleed backdrop: the team photos sliding behind a purple wash, darkest on the
 * left where the text sits. Decorative; place it inside a `relative isolate` section.
 */
export function CareersHeroBackground() {
  return (
    <>
      <PhotoSlides slides={slides} sizes="100vw" effect="slide" className="absolute inset-0 -z-20" />
      <div
        aria-hidden
        className={`absolute inset-0 -z-10 ${photoOverlayClass} lg:bg-[linear-gradient(90deg,rgb(31_15_49/0.94)_0%,rgb(54_26_86/0.82)_45%,rgb(54_26_86/0.35)_100%)]`}
      />
    </>
  );
}
