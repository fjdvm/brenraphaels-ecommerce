import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import {
  decideRouteAccess,
  hasSessionCookie,
  returnPathHeader,
  sessionCookieValue,
} from "@/lib/auth/route-access";
import { checkBurst, isRateLimitTarget } from "@/lib/rate-limit/burst";
import { getLimiter } from "@/lib/rate-limit/limiter";
import { legacyHostRedirect } from "@/lib/site/legacy-host";

/** The 429 to send when this API call or Server Action is over its burst limit; null otherwise, or when the limiter can't run. */
async function burstLimited(request: NextRequest): Promise<Response | null> {
  if (!isRateLimitTarget(request.nextUrl.pathname, request.headers)) return null;
  try {
    return await checkBurst({ headers: request.headers, session: sessionCookieValue(request.cookies.getAll()) }, getLimiter());
  } catch (error) {
    console.error("Rate limiter unavailable; allowing the request", error);
    return null;
  }
}

// A fast cookie check only. It is not a security boundary: protected layouts
// verify the real session on the server. API calls and Server Actions also pass the burst limit.
export async function proxy(request: NextRequest) {
  const moved = legacyHostRedirect(request);
  if (moved) return moved;

  const { pathname, search } = request.nextUrl;
  const limited = await burstLimited(request);
  if (limited) return limited;
  // API routes check their own session; only the burst limit applies to them here.
  if (pathname.startsWith("/api/")) return NextResponse.next();

  const access = decideRouteAccess({
    pathname,
    search,
    hasSession: hasSessionCookie(request.cookies.getAll()),
  });

  if (access.action === "redirect") {
    return NextResponse.redirect(new URL(access.to, request.url));
  }

  // Lets a server-side check send a signed-out visitor back where they were going.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(returnPathHeader, `${pathname}${search}`);
  return NextResponse.next({ request: { headers: requestHeaders } });
}

export const config = {
  matcher: [
    // Skip Neon Auth and webhook endpoints, Next.js internals and static files.
    "/((?!api/|_next/|favicon.ico|icon.jpeg|robots.txt|sitemap.xml|manifest.webmanifest|.*\\.(?:jpe?g|png|svg|webp|ico)$).*)",
    // API routes, for the burst limit only (see `isRateLimitTarget` for the ones never limited).
    "/api/:path*",
  ],
};
