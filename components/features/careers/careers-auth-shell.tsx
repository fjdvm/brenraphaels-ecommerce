import { ShoppingCart } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { CareersAuthMobileHeading } from "@/components/features/careers/careers-auth-mobile-heading";
import { CareersLogo } from "@/components/features/careers/careers-logo";
import { PhotoSlides, photoOverlayClass } from "@/components/shared/photo-slides";

const slides = [
  { src: "/images/careers/team.jpg", position: "object-[55%_center]" },
  { src: "/images/careers/booth-united-ube.webp", position: "object-[center_55%]" },
  { src: "/images/careers/booth-tatak-pinoy.webp", position: "object-[center_70%]" },
] as const;

/** Split-screen frame for the applicant sign-in, sign-up and password pages: crossfading team photos and a form. */
export function CareersAuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-screen flex-1 lg:grid-cols-[minmax(0,min(45%,860px))_1fr]">
      <aside
        data-theme="dark"
        className="relative isolate flex flex-col justify-between gap-3 overflow-hidden bg-tertiary px-5 py-7 text-white lg:sticky lg:top-0 lg:h-screen lg:justify-start lg:gap-6 lg:px-[60px] lg:py-[50px]"
      >
        <PhotoSlides slides={slides} sizes="(min-width: 1024px) 45vw, 100vw" className="absolute inset-0 -z-20 hidden lg:block" />
        <div aria-hidden className={`absolute inset-0 -z-10 hidden lg:block ${photoOverlayClass}`} />

        <div className="flex items-center gap-4">
          <CareersLogo inverse markClassName="rounded-[14px]" />
          <span aria-hidden className="hidden h-8 w-px bg-white lg:block" />
          <Link href="/careers" className="hidden font-serif text-[22px] leading-[1.3] lg:block">
            Careers
          </Link>
        </div>

        <CareersAuthMobileHeading />

        <div aria-hidden className="hidden flex-[2] lg:block" />
        <div className="hidden flex-col gap-[22px] lg:flex">
          <p className="text-xs font-medium uppercase leading-normal tracking-[0.15em] text-accent">
            Bren Raphael&apos;s Careers
          </p>
          <p className="max-w-[560px] font-serif text-[54px] leading-[1.2]">
            Grow with our small-batch kitchen.
          </p>
        </div>
        <div aria-hidden className="hidden flex-1 lg:block" />

        <p className="hidden text-xs tracking-[0.35px] text-white/55 lg:block">
          &copy; 2026 Bren Raphael&apos;s Ube Jam &amp; Halaya
        </p>
      </aside>

      <div className="flex flex-col items-center justify-center gap-[18px] bg-surface px-4 pb-8 pt-6 lg:gap-5 lg:px-8 lg:py-10">
        {children}
        <div className="flex w-full max-w-[540px] items-center gap-3 bg-lavender-soft px-4 py-3.5 text-xs tracking-[0.35px] text-primary sm:px-[18px] sm:text-body">
          <ShoppingCart aria-hidden className="size-4 shrink-0 sm:size-[18px]" />
          <p className="flex-1">Applicant accounts are separate from shop accounts.</p>
          <Link href="/" className="hidden shrink-0 font-medium text-primary underline underline-offset-2 sm:block">
            Shopping? Go to the shop
          </Link>
        </div>
      </div>
    </div>
  );
}
