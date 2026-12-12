"use client";

import type { ComponentProps } from "react";
import { useFormStatus } from "react-dom";
import { useSubmitReady } from "@/hooks/use-form-ready";
import { useReportLoading } from "@/hooks/use-loading-bar";
import { Spinner } from "@/components/ui/spinner";

/**
 * Submit button that stays disabled until its form meets its requirements (required fields filled,
 * boxes ticked, `extra` met), and disables itself and swaps its label while the form is submitting.
 */
export function SubmitButton({
  children,
  pendingLabel,
  disabled,
  extra,
  ...props
}: Omit<ComponentProps<"button">, "type" | "ref"> & { pendingLabel: string; extra?: (form: HTMLFormElement) => boolean }) {
  const { pending } = useFormStatus();
  const [ready, readyRef] = useSubmitReady(extra);
  useReportLoading(pending);
  return (
    <button {...props} ref={readyRef} type="submit" disabled={pending || disabled || !ready} aria-busy={pending} className={`${props.className ?? ""} inline-flex items-center justify-center gap-2 disabled:cursor-not-allowed disabled:opacity-60`}>
      {pending ? <Spinner /> : null}
      {pending ? pendingLabel : children}
    </button>
  );
}
