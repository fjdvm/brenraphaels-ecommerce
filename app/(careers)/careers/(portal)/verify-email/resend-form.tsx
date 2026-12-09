"use client";

import { useActionState } from "react";

import { resendApplicantVerification, type ResendApplicantVerificationState } from "./actions";
import { Spinner } from "@/components/ui/spinner";

export function ResendApplicantVerification({ email }: { email: string }) {
  const [state, action, pending] = useActionState<ResendApplicantVerificationState>(resendApplicantVerification, {});
  return (
    <form action={action} className="mt-6">
      <p className="text-on-surface-variant">We sent a verification link to <strong>{email}</strong>. Open it to finish.</p>
      <button type="submit" disabled={pending} className="mt-4 inline-flex items-center gap-2 bg-primary px-5 py-3 font-semibold text-on-primary disabled:opacity-60">{pending ? <Spinner /> : null}{pending ? "Sending…" : "Send a new link"}</button>
      {state.message ? <p role="status" className="mt-3 text-sm text-on-surface-variant">{state.message}</p> : null}
    </form>
  );
}
