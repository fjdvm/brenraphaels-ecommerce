import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { readHrms } from "./hrms-read";

type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/**
 * The start date once HR has changed it. The Offer keeps the date it was written with; HR changes the hired Employee's
 * (`hrms_employees.start_date`), so that is the current one. Read-only: a start date is never editable in Careers.
 * Null when the Offer has no Employee yet, or HRMS has not created the table.
 */
export async function readCurrentStartDate(db: Db, offerId: number): Promise<string | null> {
  const rows = await readHrms<{ start_date: string }>(db, sql`select start_date::text as start_date from hrms_employees where offer_id = ${offerId} limit 1`);
  return rows[0]?.start_date ?? null;
}
