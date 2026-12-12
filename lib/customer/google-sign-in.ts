import { completeProfilePath, safeReturnPath, signedInLandingPath, signInPath } from "../auth/route-access";
import type { VisitorSession, VisitorStore } from "./visitor";

/** Neon Auth's side of Continue with Google. */
export type GoogleAuth = {
  /** Google's consent page for this visit; Neon Auth sends the browser back to `callbackURL` (or `errorCallbackURL`). */
  start(urls: { callbackURL: string; errorCallbackURL: string }): Promise<string>;
  /** Turns the return trip's verifier into session cookies; null when there is nothing (valid) to exchange. */
  exchange(request: Request): Promise<{ redirectUrl: URL; cookies: string[] } | null>;
};

/** Where Google sends the browser back: the callback route, which finishes the sign-in. */
export const googleCallbackPath = "/auth/google/callback";
/** The query parameter Neon Auth adds on the return trip. */
export const googleVerifierParam = "neon_auth_session_verifier";

export const googleErrorMessages = {
  google: "Google sign-in didn't finish. Please try again.",
  deleted: "This account was closed. Sign up with your email to come back.",
} as const;
export type GoogleError = keyof typeof googleErrorMessages;

export function isGoogleError(value: string | null | undefined): value is GoogleError {
  return value === "google" || value === "deleted";
}

/**
 * The callback and error URLs for one Google sign-in, keeping where the person was going. Careers passes its own
 * paths (its cookies live under /careers).
 */
export function googleUrls(
  site: string,
  next: string | null | undefined,
  paths: { callback: string; signIn: string } = { callback: googleCallbackPath, signIn: signInPath },
) {
  const safeNext = safeReturnPath(next);
  const callback = new URL(paths.callback, `${site}/`);
  const error = new URL(paths.signIn, `${site}/`);
  error.searchParams.set("error", "google");
  if (safeNext) {
    callback.searchParams.set("next", safeNext);
    error.searchParams.set("next", safeNext);
  }
  return { callbackURL: callback.toString(), errorCallbackURL: error.toString() };
}

export type GoogleLanding =
  /** No session came back: Google or Neon Auth did not finish. */
  | { kind: "failed"; to: string }
  /** A closed account: signed out again, never let back in through Google. */
  | { kind: "deleted"; to: string }
  /** A login with no Customer yet (a Google sign-up): contact number and Address come next. */
  | { kind: "new"; userId: string; to: string }
  /** An existing Customer, whichever way they first signed up. */
  | { kind: "customer"; userId: string; fullName: string; to: string };

/** Decides where a Customer lands once Google brought them back with a session. */
export async function decideGoogleLanding(
  session: VisitorSession,
  next: string | null | undefined,
  dependencies: { visitorStore: VisitorStore; isDeleted(email: string): Promise<boolean> },
): Promise<GoogleLanding> {
  if (!session) return { kind: "failed", to: `${signInPath}?error=google` };
  // A Deleted Customer's old login may still exist, and Google links to it by email: refuse it as the password does.
  if (await dependencies.isDeleted(session.email.toLowerCase())) return { kind: "deleted", to: `${signInPath}?error=deleted` };
  const customer = await dependencies.visitorStore.findCustomer(session.userId);
  if (!customer) return { kind: "new", userId: session.userId, to: completeProfilePath };
  return { kind: "customer", userId: session.userId, fullName: customer.fullName, to: safeReturnPath(next) ?? signedInLandingPath };
}
