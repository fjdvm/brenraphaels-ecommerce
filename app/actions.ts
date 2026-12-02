"use server";

import { redirect } from "next/navigation";

import { recordCustomerAudit } from "@/lib/audit/record";
import { getVisitorSession, signOutVisitor } from "@/lib/neon-auth/server";

export async function signOut() {
  const visitor = await getVisitorSession().catch(() => null);
  await signOutVisitor();
  if (visitor) await recordCustomerAudit({ userId: visitor.userId }, "customer.signed_out", "Signed out.");
  redirect("/");
}
