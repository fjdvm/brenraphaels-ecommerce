import {
  AuthCard,
  AuthError,
  AuthHeading,
} from "@/components/features/auth/auth-card";
import { GoogleButton } from "@/components/features/auth/google-button";
import { googleErrorMessages, type GoogleError } from "@/lib/customer/google-sign-in";

/**
 * Sign in to the shop. Google is the only way in (owner's decision, 2026-12-13): there is no email sign-in and no
 * separate sign-up. A first Google sign-in makes the account, and the Customer then finishes their profile.
 */
export function SignInForm({ next, googleError }: { next?: string; googleError?: GoogleError }) {
  return (
    <AuthCard>
      <AuthHeading eyebrow="Welcome" title="Sign in">
        Sign in to Bren Raphael&apos;s with your Google account.
      </AuthHeading>
      {googleError ? <AuthError>{googleErrorMessages[googleError]}</AuthError> : null}
      <GoogleButton next={next} label="Sign in with Google" />
    </AuthCard>
  );
}
