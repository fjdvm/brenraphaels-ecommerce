import { and, eq, inArray, isNull, not, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { bigint, pgTable, text, timestamp } from "drizzle-orm/pg-core";

import { finishedApplicationStatuses } from "./application-progress";
import { accountCutoff, accountRetentionYears, removedEmail, REMOVED_NAME } from "./account-retention";
import type { FileRemoval } from "./file-removal";
import { applicantDocuments, applicantEducation, applicantProfiles, applicantWorkHistory, applications } from "./schema";

type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/** HRMS's table of retention holds in the shared database. Careers only reads it; HRMS owns and migrates it. */
const holds = pgTable("hrms_retention_holds", {
  id: bigint("id", { mode: "number" }).primaryKey(), subjectKind: text("subject_kind").notNull(), subjectId: text("subject_id").notNull(), liftedAt: timestamp("lifted_at", { withTimezone: true }),
});

export type ErasureResult =
  | { status: "erased"; documents: number; applicationsKept: number; alreadyErased: boolean }
  | { status: "held" }
  | { status: "pending"; reason: "files" | "login" };

/** An Applicant deleting their own account: refused while an Application is in progress. */
export type SelfDeletionResult =
  | ErasureResult
  | { status: "blocked"; applications: { referenceNumber: string; status: string }[] };

export type AccountDeletionDeps = { files: FileRemoval; removeLogin: (applicantId: string) => Promise<void>; now?: () => Date };
export type RunResult = { deleted: number; held: number; pending: number; documents: number };

const missingTable = (error: unknown): boolean => {
  for (let cause: unknown = error, depth = 0; cause && depth < 4; depth += 1, cause = (cause as { cause?: unknown }).cause) {
    if ((cause as { code?: string }).code === "42P01") return true;
  }
  return false;
};

/**
 * Deleting a Careers account (fjdvm/brenraphaels-ecommerce#468). The same routine serves the daily dormant-account job and
 * HRMS's erase request. Files and the login go first and the rows last, so a failure leaves the account whole for the next try
 * and a repeat finishes the work. Applications HRMS keeps stay linked to a blanked profile; an account with none is removed.
 * A held Applicant is never touched. Counts only; nothing personal leaves this module.
 */
export function createAccountDeletion(db: Db, deps: AccountDeletionDeps) {
  const now = deps.now ?? (() => new Date());

  /** True when HRMS has an active hold on any Application of this account. A database without HRMS's table has no holds. */
  async function isHeld(applicantId: string): Promise<boolean> {
    try {
      const own = db.select({ id: sql<string>`${applications.id}::text` }).from(applications).where(eq(applications.applicantId, applicantId));
      const [row] = await db.select({ id: holds.id }).from(holds)
        .where(and(eq(holds.subjectKind, "applicant"), isNull(holds.liftedAt), inArray(holds.subjectId, own))).limit(1);
      return Boolean(row);
    } catch (error) {
      if (missingTable(error)) return false;
      throw error;
    }
  }

  async function erase(applicantId: string): Promise<ErasureResult> {
    const [profile] = await db.select({ applicantId: applicantProfiles.applicantId }).from(applicantProfiles).where(eq(applicantProfiles.applicantId, applicantId));
    if (!profile) return { status: "erased", documents: 0, applicationsKept: 0, alreadyErased: true };
    if (await isHeld(applicantId)) return { status: "held" };

    const documents = await db.select({ id: applicantDocuments.id, fileId: applicantDocuments.fileId }).from(applicantDocuments).where(eq(applicantDocuments.applicantId, applicantId));
    for (const { fileId } of documents) {
      if (!fileId) continue;
      try { await deps.files.remove(fileId); } catch { return { status: "pending", reason: "files" }; }
    }
    try { await deps.removeLogin(applicantId); } catch { return { status: "pending", reason: "login" }; }

    const kept = await db.transaction(async (tx) => {
      await tx.delete(applicantDocuments).where(eq(applicantDocuments.applicantId, applicantId));
      await tx.delete(applicantEducation).where(eq(applicantEducation.applicantId, applicantId));
      await tx.delete(applicantWorkHistory).where(eq(applicantWorkHistory.applicantId, applicantId));
      const [{ count }] = await tx.select({ count: sql<number>`count(*)::int` }).from(applications).where(eq(applications.applicantId, applicantId));
      if (count === 0) await tx.delete(applicantProfiles).where(eq(applicantProfiles.applicantId, applicantId));
      else await tx.update(applicantProfiles).set({ fullName: REMOVED_NAME, email: removedEmail(applicantId), phone: null, location: null, summary: null, skills: "", jobAlertsOptIn: false, updatedAt: now() }).where(eq(applicantProfiles.applicantId, applicantId));
      return count;
    });
    return { status: "erased", documents: documents.length, applicationsKept: kept, alreadyErased: false };
  }

  /** Accounts whose last Application, or last change when they have none, is past the cutoff. Blanked profiles are not picked again. */
  async function findDormant(limit = 100): Promise<string[]> {
    const cutoff = accountCutoff(now(), accountRetentionYears());
    const last = sql`greatest(${applicantProfiles.updatedAt}, coalesce(max(${applications.createdAt}), ${applicantProfiles.updatedAt}))`;
    const rows = await db.select({ applicantId: applicantProfiles.applicantId }).from(applicantProfiles)
      .leftJoin(applications, eq(applications.applicantId, applicantProfiles.applicantId))
      .where(not(sql`${applicantProfiles.email} like 'removed-%@removed.invalid'`))
      .groupBy(applicantProfiles.applicantId, applicantProfiles.updatedAt)
      .having(sql`${last} <= ${cutoff.toISOString()}::timestamptz`).orderBy(applicantProfiles.updatedAt).limit(limit);
    return rows.map((row) => row.applicantId);
  }

  /** The daily job: erase every dormant account, one at a time, so one failure never stops the rest. */
  async function runDormant(): Promise<RunResult> {
    const total: RunResult = { deleted: 0, held: 0, pending: 0, documents: 0 };
    for (const applicantId of await findDormant()) {
      const result = await erase(applicantId).catch((): ErasureResult => ({ status: "pending", reason: "files" }));
      if (result.status === "erased") { total.deleted += result.alreadyErased ? 0 : 1; total.documents += result.documents; }
      else if (result.status === "held") total.held += 1;
      else total.pending += 1;
    }
    return total;
  }

  async function applicantForReference(referenceNumber: string): Promise<string | null> {
    const [row] = await db.select({ applicantId: applications.applicantId }).from(applications).where(eq(applications.referenceNumber, referenceNumber));
    return row?.applicantId ?? null;
  }

  /** The Applicant's Applications that are not over yet (not Hired, Rejected, Declined, Expired or Withdrawn). */
  async function inProgress(applicantId: string) {
    const rows = await db.select({ referenceNumber: applications.referenceNumber, status: applications.status })
      .from(applications).where(eq(applications.applicantId, applicantId)).orderBy(applications.createdAt);
    return rows.filter((row) => !finishedApplicationStatuses.has(row.status));
  }

  /**
   * Settings' Delete account. Refused while an Application is in progress; otherwise the same erase, and an account
   * that never saved a profile (only a login) has its login removed too.
   */
  async function deleteOwn(applicantId: string): Promise<SelfDeletionResult> {
    const open = await inProgress(applicantId);
    if (open.length > 0) return { status: "blocked", applications: open };
    const result = await erase(applicantId);
    if (result.status === "erased" && result.alreadyErased) {
      try { await deps.removeLogin(applicantId); } catch { return { status: "pending", reason: "login" }; }
    }
    return result;
  }

  return { erase, findDormant, runDormant, applicantForReference, isHeld, inProgress, deleteOwn };
}
export type AccountDeletion = ReturnType<typeof createAccountDeletion>;
