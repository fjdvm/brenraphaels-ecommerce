import { Loader2 } from "lucide-react";

import { cn } from "@/lib/utils";

/** The spinning circle shown beside every "Sending…", "Saving…" and other waiting label. Decorative: the label says what is happening. */
export function Spinner({ className }: { className?: string }) {
  return <Loader2 aria-hidden className={cn("size-4 shrink-0 animate-spin", className)} data-testid="spinner" />;
}
