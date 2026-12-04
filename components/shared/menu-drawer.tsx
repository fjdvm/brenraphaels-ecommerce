import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

import { cn } from "@/lib/utils";

/** Tailwind needs whole class names, so each breakpoint the drawer can hide from is spelled out. */
const hiddenFrom = { md: "md:hidden", lg: "lg:hidden" } as const;

/**
 * The small-screen menu: a panel on the right over a dimmed page, with a round close button. It closes on Escape, on
 * the dimmed page and on any link inside it; while open, focus sits on the close button, and it goes back to whatever
 * opened the menu once it closes.
 */
export function MenuDrawer({
  id,
  label,
  open,
  onOpenChange,
  hideFrom,
  children,
}: {
  id: string;
  label: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  hideFrom: keyof typeof hiddenFrom;
  children: ReactNode;
}) {
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButton.current?.focus();
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onOpenChange(false);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      opener?.focus();
    };
  }, [open, onOpenChange]);

  return (
    <div className={cn("fixed inset-0 z-50", hiddenFrom[hideFrom], open ? "block" : "hidden")}>
      <div aria-hidden className="absolute inset-0 bg-ink/50" onClick={() => onOpenChange(false)} />
      <div
        id={id}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onClick={(event) => (event.target as HTMLElement).closest("a") && onOpenChange(false)}
        className="absolute inset-y-0 right-0 flex w-[320px] max-w-[85vw] flex-col overflow-y-auto whitespace-normal bg-surface text-ink"
      >
        <button
          ref={closeButton}
          type="button"
          aria-label="Close menu"
          onClick={() => onOpenChange(false)}
          className="absolute right-5 top-5 grid size-10 place-items-center rounded-full bg-lavender-soft text-primary transition hover:bg-lavender"
        >
          <X aria-hidden className="size-5" />
        </button>
        {children}
      </div>
    </div>
  );
}

/** The round button that opens a MenuDrawer. */
export const menuButtonClass =
  "grid size-10 shrink-0 place-items-center rounded-full bg-lavender-soft text-primary transition hover:bg-lavender";
