/** Careers' own Continue with Google: its Neon Auth instance, and its cookies kept under /careers (ADR-0006). */
export const careersGoogleCallbackPath = "/careers/auth/google/callback";
export const careersSignInPath = "/careers/signin";
export const careersGooglePaths = { callback: careersGoogleCallbackPath, signIn: careersSignInPath };

/**
 * A session cookie from Careers' Neon Auth, moved under /careers. The Applicant's cookies have the Customer's names,
 * so at the root path they would replace the Customer's session.
 */
export function scopeCookieToCareers(setCookie: string) {
  const [pair, ...attributes] = setCookie.split(";").map((part) => part.trim());
  const kept = attributes.filter((attribute) => !/^path=/i.test(attribute));
  return [pair, ...kept, "Path=/careers"].join("; ");
}
