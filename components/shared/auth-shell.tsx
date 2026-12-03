import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";

import { PhotoSlides, photoOverlayClass } from "@/components/shared/photo-slides";

const slides = [
  { src: "/images/auth/ube-lumpia-boxes.webp", position: "object-[center_60%]" },
  { src: "/images/auth/ube-lumpia.webp", position: "object-center" },
  { src: "/images/auth/ube-jam-toast.webp", position: "object-center" },
] as const;

/** Split-screen frame for the sign-in, sign-up and password pages: brand panel with crossfading photos, and the form. */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-screen flex-1 lg:grid-cols-[minmax(0,min(45%,860px))_1fr]">
      <aside
        data-theme="dark"
        className="relative isolate flex flex-col justify-between gap-10 overflow-hidden bg-tertiary px-5 py-6 text-white sm:px-8 lg:sticky lg:top-0 lg:h-screen lg:justify-start lg:gap-6 lg:px-[60px] lg:py-[50px]"
      >
        <PhotoSlides slides={slides} sizes="(min-width: 1024px) 45vw, 100vw" className="absolute inset-0 -z-20 hidden lg:block" />
        <div aria-hidden className={`absolute inset-0 -z-10 hidden lg:block ${photoOverlayClass}`} />

        <Link
          href="/"
          aria-label="Bren Raphael's home page"
          className="flex w-fit items-center gap-3"
        >
          <Image
            src="/logo.jpeg"
            alt=""
            width={56}
            height={56}
            className="size-14 rounded-[14px] object-cover"
          />
          <span>
            <strong className="block font-serif text-xl font-normal leading-[1.3]">
              Bren Raphael&apos;s
            </strong>
            <small className="block text-[10px] font-medium uppercase leading-normal tracking-[0.18em] text-tertiary-fixed-dim">
              Ube Jam &amp; Halaya
            </small>
          </span>
        </Link>

        <div aria-hidden className="hidden flex-[2] lg:block" />
        <div className="hidden flex-col gap-6 lg:flex">
          <p className="text-xs font-medium uppercase leading-normal tracking-[0.15em] text-tertiary-fixed-dim">
            A taste of heritage, a spoonful of love
          </p>
          <p className="font-serif text-[54px] leading-[1.2]">
            Real purple yam, made the heritage way.
          </p>
          <p className="max-w-[440px] leading-[1.6] tracking-[0.35px] text-white/80">
            Artisanal Filipino ube jam and halaya, handcrafted for your table.
          </p>
        </div>
        <div aria-hidden className="hidden flex-1 lg:block" />

        <p className="hidden text-xs tracking-[0.35px] text-white/55 lg:block">
          &copy; 2026 Bren Raphael&apos;s Ube Jam &amp; Halaya
        </p>
      </aside>

      <div className="flex items-start justify-center bg-surface px-5 py-10 sm:px-8 lg:items-center lg:py-10">
        {children}
      </div>
    </div>
  );
}
