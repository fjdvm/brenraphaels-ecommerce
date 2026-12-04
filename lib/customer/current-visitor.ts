import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

import {
  completeProfilePath,
  profilePath,
  returnPathHeader,
  signInPath,
} from "@/lib/auth/route-access";
import { getDatabase } from "@/lib/db";
import { getVisitorSession } from "@/lib/neon-auth/server";
import { classifyVisitor } from "./visitor";
import { createVisitorStore } from "./visitor-store";

// Memoized per request: once navigation shell rendering is split into several
// independent Suspense slots, each would otherwise redo this DB-backed lookup.
export const currentVisitor = cache(async function currentVisitor() {
  const session = await getVisitorSession();
  return classifyVisitor(session, {
    visitorStore: createVisitorStore(getDatabase()),
  });
});

/**
 * The signed-in Customer's id, or undefined for a Visitor or a login still missing its details.
 * Lighter than `currentVisitor()` for actions that need only the id (no name or Addresses).
 */
export async function currentCustomerId(): Promise<string | undefined> {
  const session = await getVisitorSession();
  if (!session) return undefined;
  return (await createVisitorStore(getDatabase()).hasCustomer(session.userId)) ? session.userId : undefined;
}

async function redirectToSignIn(): Promise<never> {
  const path = (await headers()).get(returnPathHeader);
  redirect(path ? `${signInPath}?next=${encodeURIComponent(path)}` : signInPath);
}

/** Server-side gate for protected pages; the proxy alone is not enough. */
export async function requireCustomer() {
  const visitor = await currentVisitor();
  if (visitor.state === "signed-out") {
    return redirectToSignIn();
  }
  if (visitor.state === "needs-details") {
    redirect(completeProfilePath);
  }
  return visitor.customer;
}

/**
 * Server-side gate for the complete-profile page and its action: only a signed-in
 * login still missing its Customer details belongs there.
 */
export async function requireVisitorNeedingDetails() {
  const visitor = await currentVisitor();
  if (visitor.state === "signed-out") {
    return redirectToSignIn();
  }
  if (visitor.state === "customer") {
    redirect(profilePath);
  }
  return visitor;
}
