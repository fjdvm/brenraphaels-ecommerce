"use client";

import { Menu } from "lucide-react";
import { useState } from "react";

import { MenuDrawer, menuButtonClass } from "@/components/shared/menu-drawer";
import { cn } from "@/lib/utils";

/**
 * Header layout. From `lg` the brand, `nav` and `actions` sit in one row. Below it the row keeps the brand and the
 * always-visible `actions`, and a menu button opens `drawer` (the section links and calls to action) from the right.
 */
export function CareersHeaderShell({
  className,
  brand,
  nav,
  actions,
  drawer,
}: {
  className: string;
  brand: React.ReactNode;
  nav: React.ReactNode;
  actions: React.ReactNode;
  drawer: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className={className}>
      {brand}
      {nav}
      {actions}
      <button
        type="button"
        aria-expanded={open}
        aria-controls="careers-header-menu"
        aria-label="Open menu"
        onClick={() => setOpen(true)}
        className={cn(
          menuButtonClass,
          "lg:hidden group-data-[transparent]/header:bg-white/15 group-data-[transparent]/header:text-white group-data-[transparent]/header:hover:bg-white/25",
        )}
      >
        <Menu aria-hidden className="size-5" />
      </button>
      <MenuDrawer id="careers-header-menu" label="Careers menu" open={open} onOpenChange={setOpen} hideFrom="lg">
        {drawer}
      </MenuDrawer>
    </div>
  );
}
