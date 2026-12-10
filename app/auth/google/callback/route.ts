import { NextResponse, type NextRequest } from "next/server";

import { recordCustomerAudit } from "@/lib/audit/record";
import { isDeletedCustomerEmail } from "@/lib/customer/delete-account";
import { decideGoogleLanding, googleVerifierParam } from "@/lib/customer/google-sign-in";
import { createVisitorStore } from "@/lib/customer/visitor-store";
import { getDatabase } from "@/lib/db";
import { getVisitorSession, neonGoogleAuth, signOutVisitor } from "@/lib/neon-auth/server";
import { siteUrl } from "@/lib/site/site-url";

/**
 * A path on the shop's public address. Behind Azure the request's own URL is the container's (http://0.0.0.0:3000),
 * so a redirect must never be built from it.
 */
function onSite(path: string) {
  return new URL(path, `${siteUrl()}/`);
}

/**
 * Where Google (through Neon Auth) sends the browser back. The first visit carries the verifier and is swapped for
 * the session cookies; the second, now signed in, decides where the Customer goes.
 */
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const failed = () => NextResponse.redirect(onSite("/signin?error=google"));

  if (url.searchParams.has(googleVerifierParam)) {
    const exchanged = await neonGoogleAuth.exchange(request).catch((error: unknown) => {
      console.error("Google sign-in could not be finished at Neon Auth", error);
      return null;
    });
    if (!exchanged) return failed();
    // Back to this route, now with the session cookies and without the verifier.
    const response = NextResponse.redirect(onSite(`${exchanged.redirectUrl.pathname}${exchanged.redirectUrl.search}`));
    for (const cookie of exchanged.cookies) response.headers.append("Set-Cookie", cookie);
    return response;
  }

  const landing = await decideGoogleLanding(await getVisitorSession(), url.searchParams.get("next"), {
    visitorStore: createVisitorStore(getDatabase()),
    isDeleted: (email) => isDeletedCustomerEmail(email, getDatabase()),
  });

  if (landing.kind === "deleted") {
    await signOutVisitor().catch((error: unknown) => console.error("Signing out a closed account failed", error));
  } else if (landing.kind === "new") {
    // Recorded once per login; the welcome email and the CREOMS signal follow on Complete profile.
    await recordCustomerAudit({ userId: landing.userId }, "customer.signed_up", "Signed up with Google.", {
      metadata: { method: "google" },
      idempotency_key: `registration:${landing.userId}`,
    });
  } else if (landing.kind === "customer") {
    await recordCustomerAudit({ userId: landing.userId, fullName: landing.fullName }, "customer.signed_in", "Signed in with Google.", {
      metadata: { method: "google" },
    });
  }
  return NextResponse.redirect(onSite(landing.to));
}
