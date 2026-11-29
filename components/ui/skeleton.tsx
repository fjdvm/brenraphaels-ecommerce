"use client";

import type { ComponentProps } from "react";
import { useLoadingWhileMounted } from "@/hooks/use-loading-bar";
import { cn } from "@/lib/utils";

/** A loading placeholder. While any is on screen the top loading bar stays on: the page is still arriving. */
export function Skeleton({ className, ...props }: ComponentProps<"div">) {
  useLoadingWhileMounted();
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn("animate-pulse bg-surface-container-low", className)}
      {...props}
    />
  );
}
