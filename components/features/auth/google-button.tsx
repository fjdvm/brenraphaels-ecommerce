"use client";

import { Loader2 } from "lucide-react";
import { useActionState } from "react";

import { startGoogle, type GoogleStartState } from "@/app/(auth)/(signed-out)/google/actions";
import { AuthError } from "@/components/features/auth/auth-card";
import { Button } from "@/components/ui/button";
import { useReportLoading } from "@/hooks/use-loading-bar";

const initialState: GoogleStartState = {};

/** Google's "G" mark, in its own colours. */
function GoogleMark() {
  return (
    <svg aria-hidden viewBox="0 0 48 48" className="size-5">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

/**
 * Continue with Google, for signing in and signing up alike: an account with the same email is the same account.
 * Not optimistic (it leaves for Google), so the spinner shows at once.
 */
export function GoogleButton({
  next,
  label = "Continue with Google",
  start = startGoogle,
}: {
  next?: string;
  /** The button's words: the shop's sign-in says "Sign in with Google". */
  label?: string;
  /** The Server Action that opens Google: the Customer's by default, or Careers' for Applicants. */
  start?: (previous: GoogleStartState, formData: FormData) => Promise<GoogleStartState>;
}) {
  const [state, action, pending] = useActionState(start, initialState);
  useReportLoading(pending);
  return (
    <form action={action} className="flex flex-col gap-2.5">
      {next ? <input type="hidden" name="next" value={next} /> : null}
      <Button variant="pill-outline" size="pill-lg" className="w-full" disabled={pending} type="submit">
        {pending ? <Loader2 aria-hidden className="size-5 animate-spin" /> : <GoogleMark />}
        {pending ? "Opening Google…" : label}
      </Button>
      {state.message ? <AuthError>{state.message}</AuthError> : null}
    </form>
  );
}

/** The "or" line between Continue with Google and the email form. */
export function AuthOrDivider() {
  return (
    <div className="flex items-center gap-3 text-xs tracking-[0.35px] text-muted">
      <span aria-hidden className="h-px flex-1 bg-line" />
      or use your email
      <span aria-hidden className="h-px flex-1 bg-line" />
    </div>
  );
}
