import Image from "next/image";
import Link from "next/link";

import { cn } from "@/lib/utils";

/**
 * The brand lockup that links to Careers home; `inverse` is for dark backgrounds, and `adaptive` turns it inverse
 * while the sticky header floats transparent over the hero (see `CareersHeaderFrame`).
 */
export function CareersLogo({
  inverse = false,
  adaptive = false,
  className,
  markClassName,
}: {
  inverse?: boolean;
  adaptive?: boolean;
  className?: string;
  /** Extra classes for the logo mark image, e.g. rounding on the sign-in panel. */
  markClassName?: string;
}) {
  return (
    <Link
      href="/careers"
      aria-label="Bren Raphael's Careers home"
      className={cn("flex w-fit items-center gap-3", className)}
    >
      <Image src="/logo.jpeg" alt="" width={56} height={56} className={cn("size-14 object-cover", markClassName)} />
      <span>
        <strong
          className={cn(
            "block font-serif text-xl font-normal leading-[1.3]",
            inverse ? "text-white" : "text-primary",
            adaptive && "group-data-[transparent]/header:text-white",
          )}
        >
          Bren Raphael&apos;s
        </strong>
        <small
          className={cn(
            "block text-[10px] font-medium uppercase leading-normal tracking-[0.18em]",
            inverse ? "text-accent" : "text-muted",
            adaptive && "group-data-[transparent]/header:text-accent",
          )}
        >
          Ube Jam &amp; Halaya
        </small>
      </span>
    </Link>
  );
}
