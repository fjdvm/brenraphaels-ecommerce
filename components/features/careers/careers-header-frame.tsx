"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

/** Only the Careers landing page opens on a dark hero the header can float over. */
const transparentCareersPaths = new Set(["/careers"]);

export function careersHeaderIsTransparent(pathname: string, scrolled: boolean) {
  return transparentCareersPaths.has(pathname) && !scrolled;
}

/**
 * The sticky Careers header bar, like the shop's: transparent over the landing hero until the page scrolls, then on
 * the surface background. Children style their over-the-hero colours with `group-data-[transparent]/header:`.
 */
export function CareersHeaderFrame({ children, hidden = false }: { children: ReactNode; hidden?: boolean }) {
  const pathname = usePathname();
  const [scrolled, setScrolled] = useState(false);
  const floating = transparentCareersPaths.has(pathname);
  const transparent = careersHeaderIsTransparent(pathname, scrolled);

  useEffect(() => {
    const update = () => setScrolled(window.scrollY > 8);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);

  return (
    <header
      aria-hidden={hidden || undefined}
      data-theme={transparent ? "dark" : undefined}
      data-transparent={transparent ? "" : undefined}
      className={`group/header sticky top-0 z-20 border-b transition-colors duration-300 motion-reduce:transition-none ${
        floating ? "-mb-[97px]" : ""
      } ${transparent ? "border-transparent bg-transparent text-white" : "border-line bg-surface"}`}
    >
      {children}
    </header>
  );
}
