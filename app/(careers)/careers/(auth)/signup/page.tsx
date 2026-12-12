"use client";

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { startTransition, useActionState, useState, type FormEvent } from "react";

import { AuthError, AuthSuccess, authLinkClass } from "@/components/features/auth/auth-card";
import { AuthOrDivider, GoogleButton } from "@/components/features/auth/google-button";
import { startApplicantGoogle } from "../google/actions";
import { ApplicantAuthCard, ApplicantAuthHeading } from "@/components/features/careers/applicant-auth-card";
import { buttonVariants } from "@/components/ui/button";
import { fieldClass } from "@/components/ui/field-styles";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { cn } from "@/lib/utils";
import { nameSuffixes } from "@/lib/validators/fields";
import { runWithToast } from "@/app/(careers)/careers/_components/action-toast";
import { submitApplicantSignUp, type ApplicantSignUpState } from "./actions";
import { ResendApplicantSignUpVerification } from "./resend-verification";
import { Field, fieldProps } from "@/app/(careers)/careers/_components/field";
import { PasswordRules } from "@/app/(careers)/careers/_components/password-rules";
import { SubmitButton } from "@/app/(careers)/careers/_components/submit-button";
import { confirmedPasswordMatches } from "@/hooks/use-form-ready";

const signUpFieldClass = cn(fieldClass, "aria-invalid:border-[1.5px]");

const failedMessage = "We couldn't create your Applicant account. Please try again.";

/** Runs sign-up behind the shared card: "Creating your account…", then the result. Retry re-sends the same values. */
async function signUpWithToast(previous: ApplicantSignUpState, formData: FormData): Promise<ApplicantSignUpState> {
  let latest = previous;
  await runWithToast({
    loading: "Creating your account…",
    success: "Account created",
    error: failedMessage,
    task: async () => {
      latest = await submitApplicantSignUp(previous, formData);
      // Field errors show beside the fields, so the card just goes away.
      if (latest.status === "invalid") return { ok: false, message: "", cancelled: true };
      return latest.status === "sent" || latest.status === "exists" ? { ok: true } : { ok: false, message: latest.message ?? failedMessage };
    },
  });
  return latest;
}

export default function ApplicantSignUpPage() {
  const [state, action] = useActionState(signUpWithToast, {});
  const [password, setPassword] = useState("");
  const errors = state.fieldErrors ?? {};
  const values = state.values ?? {};
  /** Submits without React's post-action form reset, so a rejected form keeps what was typed. */
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => action(formData));
  }
  return (
    <ApplicantAuthCard>
      <ApplicantAuthHeading title="Become an applicant">
        It takes a minute. You only need to do this once.
      </ApplicantAuthHeading>
      <GoogleButton start={startApplicantGoogle} />
      <AuthOrDivider />
      <form onSubmit={submit} className="flex flex-col gap-[18px] sm:gap-[22px]" noValidate>
        <div className="grid gap-[22px] sm:grid-cols-2 sm:gap-4">
          <Field id="signup-first-name" label="First name" required error={errors.firstName?.[0]}>
            <Input {...fieldProps("signup-first-name", errors.firstName?.[0])} required name="firstName" defaultValue={values.firstName} autoComplete="given-name" maxLength={100} className={signUpFieldClass} />
          </Field>
          <Field id="signup-last-name" label="Last name" required error={errors.lastName?.[0]}>
            <Input {...fieldProps("signup-last-name", errors.lastName?.[0])} required name="lastName" defaultValue={values.lastName} autoComplete="family-name" maxLength={100} className={signUpFieldClass} />
          </Field>
        </div>
        <div className="grid gap-[22px] sm:grid-cols-[minmax(0,1fr)_9rem] sm:gap-4">
          <Field id="signup-middle-name" label="Middle name (optional)" error={errors.middleName?.[0]}>
            <Input {...fieldProps("signup-middle-name", errors.middleName?.[0])} name="middleName" defaultValue={values.middleName} autoComplete="additional-name" maxLength={100} className={signUpFieldClass} />
          </Field>
          <Field id="signup-suffix" label="Suffix (optional)" error={errors.suffix?.[0]}>
            <select {...fieldProps("signup-suffix", errors.suffix?.[0])} name="suffix" defaultValue={values.suffix ?? ""} autoComplete="honorific-suffix" className={cn("w-full border bg-white text-ink outline-none focus-visible:ring-2 focus-visible:ring-ring", signUpFieldClass)}>
              <option value="">None</option>
              {nameSuffixes.map((suffix) => <option key={suffix} value={suffix}>{suffix}</option>)}
            </select>
          </Field>
        </div>
        <Field id="signup-email" label="Email address" required error={errors.email?.[0]}>
          <Input {...fieldProps("signup-email", errors.email?.[0])} required name="email" type="email" defaultValue={values.email} autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={256} placeholder="you@example.com" className={signUpFieldClass} />
        </Field>
        <div className="grid gap-[22px] sm:grid-cols-2 sm:gap-4">
          <Field id="signup-password" label="Password" required error={errors.password?.[0]}>
            <PasswordInput {...fieldProps("signup-password", errors.password?.[0])} required name="password" autoComplete="new-password" minLength={8} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} className={signUpFieldClass} />
          </Field>
          <Field id="signup-confirm-password" label="Confirm password" required error={errors.confirmPassword?.[0]}>
            <PasswordInput {...fieldProps("signup-confirm-password", errors.confirmPassword?.[0])} required name="confirmPassword" autoComplete="new-password" minLength={8} maxLength={128} className={signUpFieldClass} />
          </Field>
        </div>
        <PasswordRules password={password} />
        {state.status === "sent" ? <AuthSuccess>Check your inbox. {state.message} Open it to finish creating your account.</AuthSuccess> : state.status === "exists" ? <AuthSuccess>{state.message}</AuthSuccess> : state.message ? <AuthError>{state.message}</AuthError> : null}
        <SubmitButton extra={confirmedPasswordMatches} pendingLabel="Creating your account…" className={cn(buttonVariants({ variant: "pill", size: "pill-lg" }), "w-full")}>
          Create applicant account
          <ArrowRight aria-hidden className="size-5" />
        </SubmitButton>
      </form>
      {(state.status === "sent" || state.status === "exists") && state.email ? <ResendApplicantSignUpVerification email={state.email} /> : null}
      <p className="text-center text-sm tracking-[0.35px] text-body">
        Already an applicant?{" "}
        <Link className={authLinkClass} href="/careers/signin">Sign in</Link>
      </p>
    </ApplicantAuthCard>
  );
}
