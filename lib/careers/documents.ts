import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { documentUploadSchema } from "../validators/document";
import type { DocumentFiles } from "./document-files";
import type { FileRemoval } from "./file-removal";
import { applicantDocuments, applications } from "./schema";
import { RESUME_CONTENT_TYPES } from "./resume-types";

type DocumentMetadata = { name: string; contentType: string; size: number };
export type ApplicantDocumentStore = {
  pending(document: DocumentMetadata & { applicantId: string; fileId: string }): Promise<number>;
  find(id: number, applicantId: string): Promise<{ fileId: string | null; confirmedAt: Date | null } | undefined>;
  markUsable(id: number, applicantId: string): Promise<void>;
  list(applicantId: string): Promise<Array<DocumentMetadata & { id: number }>>;
  /** Whether this Applicant already has a Document for this stored file (a retried attach adds nothing). */
  hasFile(applicantId: string, fileId: string): Promise<boolean>;
  /** The file id of the newest confirmed Document that is a kind of file a résumé comes in (PDF, JPG or PNG), or null. */
  latestResumeFileId(applicantId: string): Promise<string | null>;
  /** Ids of this Applicant's Documents that a sent Application lists; HR (and HRMS at hire) reads those, so they stay. */
  idsInApplications(applicantId: string): Promise<number[]>;
  /**
   * Deletes the Document row when it is this Applicant's and no Application lists it, in one statement so an Application sent
   * meanwhile still keeps it. Returns the removed file id (null when it had none), or undefined when nothing was removed.
   */
  removeUnused(id: number, applicantId: string): Promise<{ fileId: string | null } | undefined>;
};
export function createApplicantDocumentStore<TQueryResult extends PgQueryResultHKT, TSchema extends Record<string, unknown>>(db: PgDatabase<TQueryResult, TSchema>): ApplicantDocumentStore {
  return {
    async pending(document) {
      const [saved] = await db.insert(applicantDocuments).values(document).returning({ id: applicantDocuments.id });
      return saved.id;
    },
    async find(id, applicantId) {
      const [document] = await db.select({ fileId: applicantDocuments.fileId, confirmedAt: applicantDocuments.confirmedAt }).from(applicantDocuments)
        .where(and(eq(applicantDocuments.id, id), eq(applicantDocuments.applicantId, applicantId)));
      return document;
    },
    async markUsable(id, applicantId) {
      await db.update(applicantDocuments).set({ confirmedAt: new Date() })
        .where(and(eq(applicantDocuments.id, id), eq(applicantDocuments.applicantId, applicantId)));
    },
    async list(applicantId) {
      return db.select({ id: applicantDocuments.id, name: applicantDocuments.name, contentType: applicantDocuments.contentType, size: applicantDocuments.size })
        .from(applicantDocuments).where(and(eq(applicantDocuments.applicantId, applicantId), isNotNull(applicantDocuments.fileId), isNotNull(applicantDocuments.confirmedAt)))
        .orderBy(asc(applicantDocuments.id));
    },
    async hasFile(applicantId, fileId) {
      const [document] = await db.select({ id: applicantDocuments.id }).from(applicantDocuments).where(and(eq(applicantDocuments.applicantId, applicantId), eq(applicantDocuments.fileId, fileId))).limit(1);
      return Boolean(document);
    },
    async latestResumeFileId(applicantId) {
      const [document] = await db.select({ fileId: applicantDocuments.fileId }).from(applicantDocuments)
        .where(and(eq(applicantDocuments.applicantId, applicantId), isNotNull(applicantDocuments.fileId), isNotNull(applicantDocuments.confirmedAt), inArray(applicantDocuments.contentType, [...RESUME_CONTENT_TYPES])))
        .orderBy(desc(applicantDocuments.id)).limit(1);
      return document?.fileId ?? null;
    },
    async idsInApplications(applicantId) {
      const rows = await db.select({ snapshot: applications.documentsSnapshot }).from(applications).where(eq(applications.applicantId, applicantId));
      return [...new Set(rows.flatMap(({ snapshot }) => Array.isArray(snapshot) ? snapshot.map((document) => Number((document as { id?: unknown })?.id)).filter(Number.isSafeInteger) : []))];
    },
    async removeUnused(id, applicantId) {
      const [removed] = await db.delete(applicantDocuments)
        .where(and(
          eq(applicantDocuments.id, id),
          eq(applicantDocuments.applicantId, applicantId),
          sql`not exists (select 1 from ${applications} where ${applications.applicantId} = ${applicantId} and ${applications.documentsSnapshot} @> jsonb_build_array(jsonb_build_object('id', ${id}::int)))`,
        ))
        .returning({ fileId: applicantDocuments.fileId });
      return removed;
    },
  };
}

type Dependencies = { applicantId: string; store: ApplicantDocumentStore; files: DocumentFiles };
export async function prepareApplicantDocument(input: unknown, { applicantId, store, files }: Dependencies) {
  const parsed = documentUploadSchema.safeParse(input);
  if (!parsed.success) throw new Error(parsed.error.issues[0].message);
  const pending = await files.prepare(parsed.data);
  const documentId = await store.pending({ ...parsed.data, applicantId, fileId: pending.fileId });
  return { documentId, uploadUrl: pending.uploadUrl };
}
export async function confirmApplicantDocument(id: unknown, { applicantId, store, files }: Dependencies) {
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) throw new Error("Choose a valid Document.");
  const document = await store.find(id, applicantId);
  if (!document?.fileId) throw new Error("Document not found.");
  if (document.confirmedAt) return;
  await files.confirm(document.fileId);
  await files.link(document.fileId, id);
  await store.markUsable(id, applicantId);
}
/** A short-lived signed link, issued only for a confirmed Document that belongs to the signed-in Applicant. */
export async function openApplicantDocument(id: unknown, { applicantId, store, files }: Dependencies) {
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) throw new Error("Choose a valid Document.");
  const document = await store.find(id, applicantId);
  if (!document?.fileId || !document.confirmedAt) throw new Error("Document not found.");
  return files.viewUrl(document.fileId);
}

export const documentInApplicationMessage = "This Document is part of an Application you sent, so it stays. Upload a new one instead.";
export const documentRemovedMessage = "Document removed.";
/**
 * Removes one of the signed-in Applicant's Documents (for example a wrong upload) before it is used. A Document an Application
 * lists is refused, because HR and HRMS read it from that Application. The row goes first, so the Document disappears at once and
 * can never be sent afterwards; the stored file is then deleted, and a failure there is logged rather than shown (the file is
 * no longer linked to anything).
 */
export async function removeApplicantDocument(id: unknown, { applicantId, store, files }: { applicantId: string; store: ApplicantDocumentStore; files: FileRemoval }) {
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) throw new Error("Choose a valid Document.");
  const document = await store.find(id, applicantId);
  if (!document) throw new Error("Document not found.");
  if ((await store.idsInApplications(applicantId)).includes(id)) throw new Error(documentInApplicationMessage);
  const removed = await store.removeUnused(id, applicantId);
  if (!removed) throw new Error(documentInApplicationMessage);
  if (removed.fileId) {
    try {
      await files.remove(removed.fileId);
    } catch (error) {
      console.error("Removed an Applicant Document but could not delete its stored file", error);
    }
  }
}
