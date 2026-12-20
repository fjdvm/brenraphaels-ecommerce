import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import type { ApplicationOffer, OfferStatus, RequiredDocument } from "./application-offer";
import type { ApplicantDocumentStore } from "./documents";
import type { JobPostingStore } from "./job-postings";
import type { ApplicantProfile, ApplicantProfileStore } from "./profile";
import { hasForfeitedOffer, isOfferForfeited, forfeitedOfferMessage } from "./offer-forfeit";
import { readCurrentStartDate } from "./offer-start-date";
import { applications, jobPostings } from "./schema";
import { currentEmployeeMessage } from "./current-employee";

export type ApplicationStatus = "Received" | "Withdrawn" | "Hired" | "Declined" | "Expired" | "Rejected" | string;
export type ApplicationDocument = { id: number; name: string; contentType: string; size: number; requiredFor: string };
export type Application = {
  applicantId: string;
  jobPostingId: string;
  referenceNumber: string;
  status: ApplicationStatus;
  profileSnapshot: ApplicantProfile;
  documentsSnapshot: ApplicationDocument[];
  consentedAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

/** One row of the Applicant's applications list; Job Posting fields are null if the posting is gone. */
export type ApplicationSummary = {
  referenceNumber: string;
  status: ApplicationStatus;
  appliedAt: Date;
  title: string | null;
  department: string | null;
  location: string | null;
  employmentType: string | null;
};

/** An interview invitation as HRMS booked it, read from the shared database (#281). Every field is optional. Score, notes and result are never part of it. */
export type Interview = {
  startsAt?: Date;
  endsAt?: Date;
  mode?: "online" | "in-person";
  /** Platform for an online interview (e.g. Google Meet), or the venue for an in-person one. */
  where?: string;
  meetingLink?: string;
  address?: string;
  mapLink?: string;
  interviewer?: string;
};

/** What the Application page needs beyond the summary: when the status last changed and what was submitted. */
export type ApplicationSubmissionDetail = {
  updatedAt: Date;
  interview?: Interview;
  documents: ApplicationDocument[];
  profile: Pick<ApplicantProfile, "summary" | "skills" | "location">;
  /** The Offer HRMS has sent for this Application, read from the shared database. A Draft is never included. */
  offer?: ApplicationOffer;
  /** Required Documents at the Offer stage, when HR-ATS provides them; the store does not populate them yet. */
  requiredDocuments?: RequiredDocument[] | null;
};

export type ApplicationStore = {
  findForApplicantAndPosting(applicantId: string, jobPostingId: string): Promise<Application | undefined>;
  insert(application: Omit<Application, "createdAt" | "updatedAt">): Promise<void>;
  listForApplicant(applicantId: string): Promise<Application[]>;
  listSummariesForApplicant(applicantId: string): Promise<ApplicationSummary[]>;
  /** One of the Applicant's own Applications by Reference number; undefined if it doesn't exist or belongs to someone else. */
  findSummaryForApplicant(applicantId: string, referenceNumber: string): Promise<ApplicationSummary | undefined>;
  /** The submitted snapshot of one of the Applicant's own Applications; undefined if it doesn't exist or belongs to someone else. */
  findSubmissionForApplicant(applicantId: string, referenceNumber: string): Promise<ApplicationSubmissionDetail | undefined>;
  /** The Offer HRMS sent for the Applicant's own Application, or undefined (no such Application, no Offer yet, or a Draft). */
  /** Whether HRMS forfeited the Applicant's Offer for this Job Posting; other Job Postings are unaffected. */
  hasForfeitedOffer(applicantId: string, jobPostingId: string): Promise<boolean>;
  findOfferForApplicant(applicantId: string, referenceNumber: string): Promise<ApplicationOffer | undefined>;
  /** Application status keyed by Job Posting id, for marking roles already applied to. */
  statusesByPostingForApplicant(applicantId: string): Promise<Record<string, ApplicationStatus>>;
  withdraw(referenceNumber: string, applicantId: string): Promise<ApplicationStatus | undefined>;
  /** Mirrors an HR-ATS Application-status change into the local read-model (ADR-0005). */
  updateStatus(referenceNumber: string, status: ApplicationStatus): Promise<boolean>;
  /** Updates the profile snapshot only while the Application is still `Received`, i.e. not yet Frozen by a status change. */
  updateProfileSnapshotIfReceived(referenceNumber: string, profileSnapshot: ApplicantProfile): Promise<boolean>;
};

const finalApplicationStatuses = new Set(["Hired", "Declined", "Expired", "Rejected", "Withdrawn"]);

function isUniqueViolation(error: unknown, constraintName: string) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "23505" &&
    "constraint_name" in error &&
    (error as { constraint_name?: unknown }).constraint_name === constraintName
  );
}

export function canWithdrawApplication(status: ApplicationStatus) {
  return !finalApplicationStatuses.has(status);
}

function asApplication(row: typeof applications.$inferSelect): Application {
  return {
    applicantId: row.applicantId,
    jobPostingId: row.jobPostingId,
    referenceNumber: row.referenceNumber,
    status: row.status,
    profileSnapshot: row.profileSnapshot as ApplicantProfile,
    documentsSnapshot: row.documentsSnapshot as ApplicationDocument[],
    consentedAt: row.consentedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

type InterviewRow = {
  starts_at: Date | string;
  ends_at: Date | string;
  type: string;
  interviewer_name: string;
  meeting_link: string | null;
  map_link: string | null;
  province: string | null;
  city: string | null;
  address: string | null;
};

const undefinedTable = "42P01";

/** The Interview HRMS booked for an Application. Selects only the Applicant-safe columns, so the score, private notes and result can never reach a page. Reads as none until HRMS has created its table. */
async function findInterview<TQueryResult extends PgQueryResultHKT, TSchema extends Record<string, unknown>>(db: PgDatabase<TQueryResult, TSchema>, applicationId: number): Promise<Interview | undefined> {
  let rows: InterviewRow[];
  try {
    const result = await db.execute(sql`select starts_at, ends_at, type, interviewer_name, meeting_link, map_link, province, city, address from hrms_application_interviews where application_id = ${applicationId} limit 1`);
    rows = (Array.isArray(result) ? result : (result as { rows?: InterviewRow[] }).rows ?? []) as InterviewRow[];
  } catch (error) {
    const code = (error as { code?: unknown; cause?: { code?: unknown } }).code ?? (error as { cause?: { code?: unknown } }).cause?.code;
    if (code === undefinedTable || /hrms_application_interviews.*does not exist/.test(String((error as Error).message))) return undefined;
    throw error;
  }
  const row = rows[0];
  if (!row) return undefined;
  const clean = (value: string | null) => (value?.trim() ? value.trim() : undefined);
  const online = row.type === "Online";
  const place = [clean(row.city), clean(row.province)].filter(Boolean).join(", ");
  return {
    startsAt: new Date(row.starts_at),
    endsAt: new Date(row.ends_at),
    mode: online ? "online" : "in-person",
    ...(online ? { meetingLink: clean(row.meeting_link) } : { where: place || undefined, address: clean(row.address), mapLink: clean(row.map_link) }),
    interviewer: clean(row.interviewer_name),
  };
}

type OfferRow = {
  id: number;
  status: string;
  monthly_salary: number;
  start_date: string;
  employment_type: string;
  schedule: string;
  probation: string;
  reports_to: string;
  branch: string;
  sent_at: Date | string | null;
  reply_by: string | null;
  replied_at: Date | string | null;
};

const undefinedColumn = "42703";

/**
 * The Offer HRMS sent for an Application, read from the shared database (ADR-0002). Careers never writes it: replies go to HRMS.
 * A Draft is not read, so the Applicant never sees an unfinished Offer. Selects only the Applicant-safe columns. Reads as none until
 * HRMS has created its table and columns.
 */
async function findOffer<TQueryResult extends PgQueryResultHKT, TSchema extends Record<string, unknown>>(db: PgDatabase<TQueryResult, TSchema>, applicationId: number): Promise<ApplicationOffer | undefined> {
  let rows: OfferRow[];
  try {
    const result = await db.execute(sql`select id, status, monthly_salary, start_date::text as start_date, employment_type, schedule, probation, reports_to, branch, sent_at, reply_by::text as reply_by, replied_at from hrms_offers where application_id = ${applicationId} and status in ('Sent', 'Accepted', 'Declined') limit 1`);
    rows = (Array.isArray(result) ? result : (result as { rows?: OfferRow[] }).rows ?? []) as OfferRow[];
  } catch (error) {
    const code = (error as { code?: unknown; cause?: { code?: unknown } }).code ?? (error as { cause?: { code?: unknown } }).cause?.code;
    if (code === undefinedTable || code === undefinedColumn || /hrms_offers.*does not exist|column .* does not exist/.test(String((error as Error).message))) return undefined;
    throw error;
  }
  const row = rows[0];
  if (!row) return undefined;
  return {
    id: Number(row.id),
    status: row.status as OfferStatus,
    monthlyPay: Number(row.monthly_salary),
    startDate: row.start_date,
    employmentType: row.employment_type,
    schedule: row.schedule,
    probation: row.probation,
    reportsTo: row.reports_to,
    branch: row.branch,
    sentAt: row.sent_at ? new Date(row.sent_at) : null,
    replyBy: row.reply_by,
    repliedAt: row.replied_at ? new Date(row.replied_at) : null,
  };
}

/** What HRMS has done to the Offer since it was sent: forfeited, or its start date changed. Both are read, never written, here. */
async function withHrmsFacts<TQueryResult extends PgQueryResultHKT, TSchema extends Record<string, unknown>>(db: PgDatabase<TQueryResult, TSchema>, applicationId: number, offer: ApplicationOffer): Promise<ApplicationOffer> {
  const [forfeited, startDate] = await Promise.all([isOfferForfeited(db, applicationId), readCurrentStartDate(db, offer.id)]);
  return { ...offer, startDate: startDate ?? offer.startDate, ...(forfeited ? { forfeited: true } : {}) };
}

function selectSummaries<TQueryResult extends PgQueryResultHKT, TSchema extends Record<string, unknown>>(db: PgDatabase<TQueryResult, TSchema>) {
  return db
    .select({
      referenceNumber: applications.referenceNumber,
      status: applications.status,
      appliedAt: applications.createdAt,
      title: jobPostings.title,
      department: jobPostings.department,
      location: jobPostings.location,
      employmentType: jobPostings.employmentType,
    })
    .from(applications)
    .leftJoin(jobPostings, eq(applications.jobPostingId, jobPostings.id));
}

export function createApplicationStore<TQueryResult extends PgQueryResultHKT, TSchema extends Record<string, unknown>>(db: PgDatabase<TQueryResult, TSchema>): ApplicationStore {
  return {
    async findForApplicantAndPosting(applicantId, jobPostingId) {
      const [application] = await db.select().from(applications).where(and(eq(applications.applicantId, applicantId), eq(applications.jobPostingId, jobPostingId))).limit(1);
      return application && asApplication(application);
    },
    async insert(application) {
      await db.insert(applications).values(application);
    },
    async listForApplicant(applicantId) {
      const rows = await db.select().from(applications).where(eq(applications.applicantId, applicantId)).orderBy(asc(applications.createdAt));
      return rows.map(asApplication);
    },
    async listSummariesForApplicant(applicantId) {
      return selectSummaries(db).where(eq(applications.applicantId, applicantId)).orderBy(desc(applications.createdAt));
    },
    async findSummaryForApplicant(applicantId, referenceNumber) {
      const [summary] = await selectSummaries(db)
        .where(and(eq(applications.applicantId, applicantId), eq(applications.referenceNumber, referenceNumber)))
        .limit(1);
      return summary;
    },
    async findSubmissionForApplicant(applicantId, referenceNumber) {
      const [row] = await db
        .select()
        .from(applications)
        .where(and(eq(applications.applicantId, applicantId), eq(applications.referenceNumber, referenceNumber)))
        .limit(1);
      if (!row) return undefined;
      const { summary, skills, location } = asApplication(row).profileSnapshot;
      const [interview, found] = await Promise.all([findInterview(db, row.id), findOffer(db, row.id)]);
      const offer = found && (await withHrmsFacts(db, row.id, found));
      return { updatedAt: row.updatedAt, ...(interview ? { interview } : {}), ...(offer ? { offer } : {}), documents: asApplication(row).documentsSnapshot, profile: { summary, skills, location } };
    },
    hasForfeitedOffer: (applicantId, jobPostingId) => hasForfeitedOffer(db, applicantId, jobPostingId),
    async findOfferForApplicant(applicantId, referenceNumber) {
      const [row] = await db
        .select({ id: applications.id })
        .from(applications)
        .where(and(eq(applications.applicantId, applicantId), eq(applications.referenceNumber, referenceNumber)))
        .limit(1);
      return row ? findOffer(db, row.id) : undefined;
    },
    async statusesByPostingForApplicant(applicantId) {
      const rows = await db
        .select({ jobPostingId: applications.jobPostingId, status: applications.status })
        .from(applications)
        .where(eq(applications.applicantId, applicantId));
      return Object.fromEntries(rows.map((row) => [row.jobPostingId, row.status]));
    },
    async withdraw(referenceNumber, applicantId) {
      const [application] = await db.select().from(applications).where(and(eq(applications.referenceNumber, referenceNumber), eq(applications.applicantId, applicantId))).limit(1);
      if (!application) return undefined;
      if (!canWithdrawApplication(application.status)) return application.status;
      await db.update(applications).set({ status: "Withdrawn", updatedAt: new Date() }).where(eq(applications.id, application.id));
      return "Withdrawn";
    },
    async updateStatus(referenceNumber, status) {
      const updated = await db
        .update(applications)
        .set({ status, updatedAt: new Date() })
        .where(eq(applications.referenceNumber, referenceNumber))
        .returning({ id: applications.id });
      return updated.length > 0;
    },
    async updateProfileSnapshotIfReceived(referenceNumber, profileSnapshot) {
      const updated = await db
        .update(applications)
        .set({ profileSnapshot, updatedAt: new Date() })
        .where(and(eq(applications.referenceNumber, referenceNumber), eq(applications.status, "Received")))
        .returning({ id: applications.id });
      return updated.length > 0;
    },
  };
}

type ApplicantIdentity = { userId: string; email: string; verified: boolean };
type SubmissionDependencies = {
  identity: ApplicantIdentity;
  profile: Pick<ApplicantProfileStore, "find">;
  documents: Pick<ApplicantDocumentStore, "list">;
  postings: Pick<JobPostingStore, "findOpen">;
  applications: ApplicationStore;
  makeReferenceNumber(): string;
  sendConfirmationEmail(recipient: string, application: { referenceNumber: string; jobTitle: string }): Promise<void>;
  /** Whether the email belongs to a current Employee of Bren Raphael's, who can browse Careers but not apply. */
  isCurrentEmployee(email: string): Promise<boolean>;
  /** The reason an Applicant's Location is too far from a Job Posting's location to apply, or null. Left out, no distance rule applies. */
  distanceError?(applicantLocation: string | undefined, jobLocation: string): Promise<string | null>;
};

export async function submitApplication(input: { jobPostingId: string; documentIds: number[]; consent: boolean }, dependencies: SubmissionDependencies) {
  if (!dependencies.identity.verified) throw new Error("Verify your email before applying.");
  if (await dependencies.isCurrentEmployee(dependencies.identity.email)) throw new Error(currentEmployeeMessage);
  const [profile, posting, availableDocuments, existing] = await Promise.all([
    dependencies.profile.find(dependencies.identity.userId),
    dependencies.postings.findOpen(input.jobPostingId),
    dependencies.documents.list(dependencies.identity.userId),
    dependencies.applications.findForApplicantAndPosting(dependencies.identity.userId, input.jobPostingId),
  ]);
  if (!profile) throw new Error("Complete your Applicant profile before applying.");
  if (!posting) throw new Error("This Job Posting is no longer open.");
  if (existing) throw new Error(await dependencies.applications.hasForfeitedOffer(dependencies.identity.userId, input.jobPostingId) ? forfeitedOfferMessage : "You have already applied to this Job Posting.");
  if (!input.consent) throw new Error("Consent to the data-privacy notice before submitting.");
  const tooFar = await dependencies.distanceError?.(profile.location ?? undefined, posting.location);
  if (tooFar) throw new Error(tooFar);
  if (input.documentIds.length !== posting.requiredDocuments.length || new Set(input.documentIds).size !== input.documentIds.length) throw new Error("Select a Document for every required document.");
  const selectedDocuments = input.documentIds.map((id, index) => {
    const document = availableDocuments.find((availableDocument) => availableDocument.id === id);
    return document && { ...document, requiredFor: posting.requiredDocuments[index] };
  });
  if (selectedDocuments.some((document) => !document)) throw new Error("Select a Document from your Applicant profile.");

  const referenceNumber = dependencies.makeReferenceNumber();
  const consentedAt = new Date();
  try {
    await dependencies.applications.insert({
      applicantId: dependencies.identity.userId,
      jobPostingId: posting.id,
      referenceNumber,
      status: "Received",
      profileSnapshot: profile,
      documentsSnapshot: selectedDocuments as ApplicationDocument[],
      consentedAt,
    });
  } catch (error) {
    if (isUniqueViolation(error, "applications_applicant_posting_unique")) throw new Error("You have already applied to this Job Posting.");
    throw error;
  }
  try {
    await dependencies.sendConfirmationEmail(dependencies.identity.email, { referenceNumber, jobTitle: posting.title });
    return { referenceNumber, confirmationEmailSent: true };
  } catch {
    return { referenceNumber, confirmationEmailSent: false };
  }
}

/** An Application is Frozen once HR-ATS marks its status past `Received`, or its Job Posting's deadline passes, whichever happens first (ADR-0005). */
export function isApplicationFrozen(status: ApplicationStatus, jobPostingDeadline: Date, now: Date = new Date()) {
  return status !== "Received" || jobPostingDeadline <= now;
}

type ProfileSyncDependencies = {
  applications: Pick<ApplicationStore, "listForApplicant" | "updateProfileSnapshotIfReceived">;
  postings: Pick<JobPostingStore, "findById">;
};

/** Carries a base-profile edit into every one of the Applicant's still-unfrozen Application snapshots; Frozen Applications are left untouched. */
export async function syncApplicationProfileSnapshots(applicantId: string, profile: ApplicantProfile, dependencies: ProfileSyncDependencies) {
  const applicantApplications = await dependencies.applications.listForApplicant(applicantId);
  for (const application of applicantApplications) {
    const posting = application.status === "Received" ? await dependencies.postings.findById(application.jobPostingId) : undefined;
    if (!posting || isApplicationFrozen(application.status, posting.deadline)) continue;
    await dependencies.applications.updateProfileSnapshotIfReceived(application.referenceNumber, profile);
  }
}

export async function withdrawApplication(
  referenceNumber: string,
  store: ApplicationStore,
  applicantId: string,
) {
  const status = await store.withdraw(referenceNumber, applicantId);
  if (!status) throw new Error("Application not found.");
  if (status !== "Withdrawn") throw new Error("This Application has reached a final status and cannot be withdrawn.");
  return { status };
}
