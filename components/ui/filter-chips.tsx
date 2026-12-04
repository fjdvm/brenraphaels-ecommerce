"use client";

import { cn } from "@/lib/utils";

export type FilterChip<T extends string> = { id: T; label: string; count?: number };

/** A row of pill toggles, one pressed: the status filter on My orders and Delivery. A count shows when above zero. */
export function FilterChips<T extends string>({ chips, value, onChange, label }: { chips: FilterChip<T>[]; value: T; onChange: (id: T) => void; label: string }) {
  return (
    <div aria-label={label} className="flex flex-wrap gap-2.5" role="group">
      {chips.map(({ id, label: text, count }) => {
        const active = value === id;
        return (
          <button
            aria-pressed={active}
            className={cn(
              "flex items-center gap-2 rounded-full border px-[18px] py-[9px] text-sm font-medium tracking-[0.45px] transition-colors",
              active ? "border-primary bg-primary text-white" : "border-line bg-white text-ink hover:bg-lavender-soft",
            )}
            key={id}
            onClick={() => onChange(id)}
            type="button"
          >
            {text}
            {count ? <span className={cn("text-xs font-normal", active ? "text-accent" : "text-muted")}>{count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
