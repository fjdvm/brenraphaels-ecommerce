import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { readHrms } from "./hrms-read";

type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/**
 * Only HRMS forfeits an Offer (it marks `hrms_offers.forfeited_at`); Careers reads that mark and never decides a forfeit itself.
 * The Application is Rejected at the same moment, so this is what tells a forfeit from an ordinary rejection.
 */
export const forfeitedOfferMessage = "Your offer for this role has ended because the required documents were not submitted. You can still apply for other open roles.";

/** Whether HRMS has forfeited the Offer of an Application. */
export async function isOfferForfeited(db: Db, applicationId: number): Promise<boolean> {
  const rows = await readHrms<{ forfeited: boolean }>(db, sql`select true as forfeited from hrms_offers where application_id = ${applicationId} and forfeited_at is not null limit 1`);
  return rows.length > 0;
}

/** Whether the Applicant's Offer for this Job Posting was forfeited. Other Job Postings are not affected. */
export async function hasForfeitedOffer(db: Db, applicantId: string, jobPostingId: string): Promise<boolean> {
  const rows = await readHrms<{ forfeited: boolean }>(db, sql`
    select true as forfeited from applications a join hrms_offers o on o.application_id = a.id
    where a.applicant_id = ${applicantId} and a.job_posting_id = ${jobPostingId} and o.forfeited_at is not null limit 1`);
  return rows.length > 0;
}
