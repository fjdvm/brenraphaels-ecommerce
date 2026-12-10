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

/**
 * Whether this email belongs to a current Employee: someone Onboarding, Probationary or Regular in HRMS whose personal email (copied
 * from their Application) or live Portal account request's work email is this one, ignoring case and surrounding spaces. A current
 * Employee can browse Careers but not apply. Read-only, from the HRMS tables in the shared database; false until HRMS has created them.
 */
export async function isCurrentEmployee(db: Db, email: string): Promise<boolean> {
  const wanted = email.trim().toLowerCase();
  if (!wanted) return false;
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
