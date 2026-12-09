"use client";

import type { ComponentProps } from "react";
import { useFormStatus } from "react-dom";
import { useReportLoading } from "@/hooks/use-loading-bar";
import { Spinner } from "@/components/ui/spinner";

/** Submit button that disables itself and swaps its label while its parent form is submitting. */
export function SubmitButton({
  children,
  pendingLabel,
  disabled,
  ...props
}: Omit<ComponentProps<"button">, "type"> & { pendingLabel: string }) {
  const { pending } = useFormStatus();
  useReportLoading(pending);
  return (
    <button {...props} type="submit" disabled={pending || disabled} aria-busy={pending} className={`${props.className ?? ""} inline-flex items-center justify-center gap-2 disabled:cursor-not-allowed disabled:opacity-60`}>
      {pending ? <Spinner /> : null}
      {pending ? pendingLabel : children}
    </button>
  );
}
