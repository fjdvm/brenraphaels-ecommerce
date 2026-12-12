"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { useReportLoading } from "@/hooks/use-loading-bar";
import { resendApplicantSignUpVerification, type ResendApplicantSignUpState } from "./actions";

const initialState: ResendApplicantSignUpState = {};

/**
 * Its own form beside the sign-up form (never nested inside it): sends the verification link again to the address
 * just signed up with.
 */
export function ResendApplicantSignUpVerification({ email }: { email: string }) {
  const [state, action, pending] = useActionState(resendApplicantSignUpVerification, initialState);
  useReportLoading(pending);
  return (
    <div className="space-y-2">
      <p className="text-sm text-body">Didn&apos;t get it? Check your spam folder, or send it again.</p>
      <form action={action}>
        <input type="hidden" name="email" value={email} />
        <Button className="w-full" variant="outline" loading={pending} type="submit">
          {pending ? "Sending…" : "Resend verification email"}
        </Button>
      </form>
      {state.message ? <p className="text-sm text-on-surface-variant" role="status">{state.message}</p> : null}
    </div>
  );
}
