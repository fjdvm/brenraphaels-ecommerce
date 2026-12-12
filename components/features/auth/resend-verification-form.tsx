"use client";

import { TurnstileWidget } from "@/components/features/auth/turnstile-widget";

import { useActionState } from "react";

import { resendVerificationEmail, type ResendVerificationState } from "@/app/(site)/verify-email/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { emailMaximumLength } from "@/lib/validators/fields";
import { useReportLoading } from "@/hooks/use-loading-bar";
import { useFormReady } from "@/hooks/use-form-ready";

const initialResendVerificationState: ResendVerificationState = {};

/**
 * Asks for a new verification email. With `fixedEmail` the address is the one just signed up with, so it is sent
 * hidden and only the button shows (the "Check your email" card after sign-up).
 */
export function ResendVerificationForm({
  defaultEmail,
  fixedEmail,
}: {
  defaultEmail?: string;
  fixedEmail?: string;
}) {
  const [state, action, pending] = useActionState(
    resendVerificationEmail,
    initialResendVerificationState,
  );
  useReportLoading(pending);
  const [ready, readyRef] = useFormReady();

  return (
    <form action={action} className={fixedEmail ? "space-y-3 text-left" : "mt-6 space-y-3 text-left"} ref={readyRef}>
      {fixedEmail ? (
        <input type="hidden" name="email" value={fixedEmail} />
      ) : (
        <>
          <Label htmlFor="email" required>
            Email address
          </Label>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={emailMaximumLength}
            defaultValue={defaultEmail}
            required
          />
        </>
      )}
      <TurnstileWidget resetKey={state} />
      <Button
        className="w-full"
        variant={fixedEmail ? "outline" : undefined}
        disabled={!ready}
        loading={pending}
        type="submit"
      >
        {pending ? "Sending…" : fixedEmail ? "Resend verification email" : "Send a new verification email"}
      </Button>
      {state.message ? (
        <p className="text-sm text-on-surface-variant" role="status">
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
