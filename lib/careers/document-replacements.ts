import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import type { RequiredDocument } from "./application-offer";
import { readHrms } from "./hrms-read";
import type { OfferDocumentType } from "./offer-documents";

/** What HR asked for, as the Applicant reads it. The previous file is never read: HRMS keeps it as Staff-only history. */
export type ReplacementRequest = { reason: string; message: string | null; dueDate: string };
export type ReplacementState = {
  /** An open "Request a new file", by document type. */
  open: Map<string, ReplacementRequest>;
  /** The day (Manila) the Applicant last answered a request, by document type: shown as "Resubmitted 13 Nov". */
  resubmitted: Map<string, string>;
};

const reasonLabels: Record<string, string> = {
  unreadable: "The file could not be read",
  "wrong-document": "It was not the document we asked for",
  expired: "The document has expired",
  incomplete: "The document is incomplete",
};

type Row = { document_type: string; reason: string; reason_detail: string | null; message: string | null; due_date: string; status: string; resolved_at: Date | string | null };

/** "Other" carries the sentence HR typed; the rest are named in plain words. */
export function reasonText(reason: string, detail: string | null) {
  return reason === "other" ? detail?.trim() || "HR asked for a new file" : reasonLabels[reason] ?? "HR asked for a new file";
}

const manilaDay = (value: Date | string) => new Date(value).toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });

/**
 * The replacement requests HR made on this Offer, read from the shared database (ADR-0001). Reads as none until HRMS has created
 * the table. Cancelled requests are not shown; a newer request replaces an older one for the same document.
 */
export async function readReplacementRequests<TQueryResult extends PgQueryResultHKT, TSchema extends Record<string, unknown>>(
  db: PgDatabase<TQueryResult, TSchema>, offerId: number,
): Promise<ReplacementState> {
  const rows = await readHrms<Row>(db as PgDatabase<PgQueryResultHKT, Record<string, unknown>>, sql`
    select document_type, reason, reason_detail, message, due_date::text as due_date, status, resolved_at
    from hrms_document_replacement_requests
    where offer_id = ${offerId} and status in ('open', 'resubmitted')
    order by requested_at asc, id asc`);
  const state: ReplacementState = { open: new Map(), resubmitted: new Map() };
  for (const row of rows) {
    if (row.status === "open") {
      state.resubmitted.delete(row.document_type);
      state.open.set(row.document_type, { reason: reasonText(row.reason, row.reason_detail), message: row.message?.trim() || null, dueDate: row.due_date });
    } else if (row.resolved_at) {
      state.open.delete(row.document_type);
      state.resubmitted.set(row.document_type, manilaDay(row.resolved_at));
    }
  }
  return state;
}

/**
 * Adds each document's open request, its Resubmitted date, and whether the Applicant may swap the file. A Submitted document may be
 * replaced while the Offer is open (HRMS refuses a locked one with a plain reason); the caller passes only an open Offer's documents.
 */
export function withReplacements(documents: Array<RequiredDocument & { type?: OfferDocumentType | string }>, state: ReplacementState): RequiredDocument[] {
  return documents.map((document) => {
    if (!document.type || document.status !== "Submitted") return document;
    return {
      ...document,
      replacement: state.open.get(document.type),
      resubmittedOn: state.resubmitted.get(document.type),
      canReplace: true,
    };
  });
}
