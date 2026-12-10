"use client";

import { useSearchParams } from "next/navigation";

import { ResetPasswordForm } from "@/components/features/auth/reset-password-form";
import { SignInForm } from "@/components/features/auth/sign-in-form";
import { isGoogleError } from "@/lib/customer/google-sign-in";

/** Reads `next` (and a Google sign-in error) on the client so the sign-in page itself never waits on the request. */
export function SignInFormWithNext() {
  const params = useSearchParams();
  const error = params.get("error");
  return <SignInForm next={params.get("next") ?? undefined} googleError={isGoogleError(error) ? error : undefined} />;
}

/** Reads `token` on the client so the reset page itself never waits on the request. */
export function ResetPasswordFormWithToken() {
  const token = useSearchParams().get("token");
  return <ResetPasswordForm token={token ?? undefined} />;
}
