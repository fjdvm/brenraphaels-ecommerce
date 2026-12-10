import { NextResponse, type NextRequest } from "next/server";

import { careersGoogleAuth, careersSession } from "@/lib/careers/auth";
import { googleVerifierParam } from "@/lib/customer/google-sign-in";
import { siteUrl } from "@/lib/site/site-url";

/** A path on the shop's public address; behind Azure the request's own URL is the container's. */
function onSite(path: string) {
  return new URL(path, `${siteUrl()}/`);
}

/**
 * Where Google (through Careers' Neon Auth) sends an Applicant back. It sits under /careers so the path-scoped
 * session-challenge cookie arrives. The first visit swaps the verifier for the session cookies; the second, signed
 * in, goes to the profile.
 */
export async function GET(request: NextRequest) {
  const failed = () => NextResponse.redirect(onSite("/careers/signin?error=google"));

  if (request.nextUrl.searchParams.has(googleVerifierParam)) {
    const exchanged = await careersGoogleAuth.exchange(request).catch((error: unknown) => {
      console.error("Applicant Google sign-in could not be finished at Neon Auth", error);
      return null;
    });
    if (!exchanged) return failed();
    const response = NextResponse.redirect(onSite(`${exchanged.redirectUrl.pathname}${exchanged.redirectUrl.search}`));
    for (const cookie of exchanged.cookies) response.headers.append("Set-Cookie", cookie);
    return response;
  }

  return (await careersSession()) ? NextResponse.redirect(onSite("/careers/profile")) : failed();
}
