import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { readHrms } from "./hrms-read";

type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/** The Employee statuses of someone who works at Bren Raphael's now (HRMS's current Employees); Resigned, Terminated and AWOL have left. */
const CURRENT_STATUSES = ["Onboarding", "Probationary", "Regular"] as const;
/** The Portal account request statuses that still hold a work email (HRMS's live requests); cancelled and declined ones do not. */
const LIVE_REQUEST_STATUSES = ["requested", "seen", "account_created", "login_sent"] as const;

/** Why a current Employee cannot apply, shown on the Apply card, the Apply page and as the submit error. */
export const currentEmployeeMessage =
  "This email belongs to a current Bren Raphael’s employee. You can still browse our openings, but you can’t apply for another role while you work with us. Sign in to the Portal instead.";

export { employeeDeletionMessage } from "./employee-deletion-message";

/**
 * Whether this email belongs to someone who works at Bren Raphael's now, ignoring case and surrounding spaces: an active Portal user
 * (asked of the Portal), or a current Employee in HRMS (someone Onboarding, Probationary or Regular whose personal email, copied from
 * their Application, or live Portal account request's work email is this one). They can browse Careers but not apply.
 */
export async function isCurrentEmployee(db: Db, email: string, portal: (email: string) => Promise<boolean> = isActivePortalUser): Promise<boolean> {
  const wanted = email.trim().toLowerCase();
  if (!wanted) return false;
  const [employee, staff] = await Promise.all([isHrmsEmployee(db, wanted), portal(wanted)]);
  return employee || staff;
}

/** A current Employee in HRMS, read from its tables in the shared database; false until HRMS has created them. */
async function isHrmsEmployee(db: Db, wanted: string): Promise<boolean> {
  const rows = await readHrms(db, sql`
    select 1 from hrms_employees e
    where e.status in (${sql.join(CURRENT_STATUSES.map((status) => sql`${status}`), sql`, `)})
      and (lower(btrim(e.email)) = ${wanted}
        or exists (select 1 from hrms_account_requests r
                   where r.employee_id = e.id
                     and r.status in (${sql.join(LIVE_REQUEST_STATUSES.map((status) => sql`${status}`), sql`, `)})
                     and lower(btrim(r.work_email)) = ${wanted}))
    limit 1`);
  return rows.length > 0;
}

/**
 * Whether an active Portal user (not Deleted, access not cut off) has this email, asked of the Portal with the Ecommerce System's
 * secret (`POST {PORTAL_URL}/api/integrations/staff-email`), which answers a single boolean. False when the Portal is not configured,
 * slow or down: the HRMS check still stands, and an Applicant is never blocked because the Portal could not answer.
 */
export async function isActivePortalUser(email: string): Promise<boolean> {
  const url = process.env.PORTAL_URL?.trim(), secret = process.env.PORTAL_ECOMMERCE_SECRET?.trim();
  if (!url || !secret) return false;
  try {
    const response = await fetch(new URL("/api/integrations/staff-email", url), {
      method: "POST",
      headers: { Authorization: `Basic ${Buffer.from(`Ecommerce:${secret}`).toString("base64")}`, "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) return false;
    const body = (await response.json()) as { staff?: unknown };
    return body.staff === true;
  } catch {
    return false;
  }
}

/** The Portal's sign-in page (brenraphaels-authentication), from PORTAL_URL; null when the Portal is not configured. */
export function portalLoginUrl(): string | null {
  const base = process.env.PORTAL_URL?.trim();
  if (!base) return null;
  try {
    return new URL("/login", base).toString();
  } catch {
    return null;
  }
}
