import { NextResponse, type NextRequest } from "next/server";

import { siteUrl } from "@/lib/site/site-url";

/**
 * Hosts the Shop used to be served on (STOREFRONT_LEGACY_HOSTS, comma-separated). A page read there
 * moves to the same path on NEXT_PUBLIC_SITE_URL, so bookmarks and links in emails already sent keep
 * working, and sign-in cookies live on one host. API calls are left alone: Xendit, Neon Auth webhooks,
 * CREOMS and the cron jobs may still call an old host, and a redirected POST would break them.
 */
export function legacyHostRedirect(request: NextRequest): NextResponse | null {
  const legacy = (process.env.STOREFRONT_LEGACY_HOSTS ?? "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  if (legacy.length === 0) return null;

  const host = (request.headers.get("host") ?? request.nextUrl.host).toLowerCase().replace(/:\d+$/, "");
  if (!legacy.includes(host)) return null;
  if (request.method !== "GET" && request.method !== "HEAD") return null;

  const { pathname, search } = request.nextUrl;
  if (pathname.startsWith("/api/")) return null;

  const target = new URL(`${pathname}${search}`, `${siteUrl()}/`);
  if (target.hostname.toLowerCase() === host) return null;

  return NextResponse.redirect(target, 308);
}
