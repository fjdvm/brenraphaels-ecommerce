import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { ApplicationEndState } from "../app/(careers)/careers/_components/application-end-state";
import { ApplyCard } from "../app/(careers)/careers/_components/apply-card";
import { offerPresentation } from "../lib/careers/application-offer";
import { applicationStatusDisplay } from "../lib/careers/application-status-display";
import { createApplicationStore, submitApplication } from "../lib/careers/applications";
import { forfeitedOfferMessage } from "../lib/careers/offer-forfeit";

let client: PGlite;
const profile = { fullName: "Jane Doe", phone: "09171234567", location: "Quezon City", summary: null, skills: "Baking", education: [], workHistory: [] };
const store = () => createApplicationStore(drizzle(client));

beforeEach(async () => {
  client = new PGlite();
  await client.exec(`
    create table applications (
      id integer generated always as identity primary key, applicant_id text not null, job_posting_id text not null,
      reference_number text not null unique, status text not null, profile_snapshot jsonb not null, documents_snapshot jsonb not null,
      consented_at timestamptz not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
      unique (applicant_id, job_posting_id)
    );
    create table hrms_offers (
      id integer generated always as identity primary key, application_id integer not null unique, status text not null,
      monthly_salary integer not null, start_date date not null, employment_type text not null, schedule text not null, probation text not null,
      reports_to text not null, branch text not null, sent_at timestamptz, reply_by date, replied_at timestamptz, forfeited_at timestamptz
    );
    create table hrms_employees (id integer generated always as identity primary key, offer_id integer not null unique, start_date date not null);
  `);
});
afterEach(async () => client.close());

async function application(status: string, posting = "ats-1", reference = "BR-1") {
  await client.query(
    `insert into applications (applicant_id, job_posting_id, reference_number, status, profile_snapshot, documents_snapshot, consented_at) values ('applicant-1', $1, $2, $3, $4, '[]', now())`,
    [posting, reference, status, JSON.stringify(profile)],
  );
}
const offer = (applicationId = 1, forfeited = false) => client.query(
  `insert into hrms_offers (application_id, status, monthly_salary, start_date, employment_type, schedule, probation, reports_to, branch, sent_at, reply_by, replied_at, forfeited_at)
   values ($1, 'Accepted', 21500, '2026-12-01', 'Full-time', 'Tue–Sun', '6 months', 'Paolo Garcia', 'Cainta branch', now(), '2026-11-20', now(), ${forfeited ? "now()" : "null"})`,
  [applicationId],
);
const read = async () => (await store().findSubmissionForApplicant("applicant-1", "BR-1"))?.offer;

describe("a forfeited Offer", () => {
  test("is read from the shared database as forfeited, and an open Offer is not", async () => {
    await application("Rejected");
    await offer(1, true);
    expect(await read()).toMatchObject({ status: "Accepted", forfeited: true });
    await client.query("update hrms_offers set forfeited_at = null");
    expect((await read())?.forfeited).toBeUndefined();
  });

  test("shows the polite message in the existing notice, with no documents, replies or details", async () => {
    await application("Rejected");
    await offer(1, true);
    const presented = offerPresentation("Rejected", await read());
    expect(presented).toEqual({ view: null, showDocuments: false, outcomeStatus: "Forfeited" });
    const markup = renderToStaticMarkup(<ApplicationEndState status={presented.outcomeStatus} closedOn="7 Dec 2026" />);
    expect(markup).toContain(forfeitedOfferMessage);
    expect(markup).toContain("documents were not submitted");
    expect(applicationStatusDisplay("Forfeited")).toMatchObject({ label: "Offer ended" });
  });

  test("a withdrawn Application stays withdrawn", async () => {
    await application("Withdrawn");
    await offer(1, true);
    expect(offerPresentation("Withdrawn", await read()).outcomeStatus).toBe("Withdrawn");
  });

  test("an ordinary rejection keeps its usual wording", async () => {
    await application("Rejected");
    await offer(1, false);
    expect(offerPresentation("Rejected", await read()).outcomeStatus).toBe("Rejected");
  });

  test("reads as not forfeited until HRMS has created the column", async () => {
    await client.exec("alter table hrms_offers drop column forfeited_at");
    await application("Offer");
    await client.query(`insert into hrms_offers (application_id, status, monthly_salary, start_date, employment_type, schedule, probation, reports_to, branch) values (1, 'Accepted', 1, '2026-12-01', 'Full-time', 's', '6 months', 'r', 'b')`);
    expect((await read())?.forfeited).toBeUndefined();
    expect(await store().hasForfeitedOffer("applicant-1", "ats-1")).toBe(false);
  });
});

describe("applying again after a forfeit", () => {
  const deps = () => ({
    identity: { userId: "applicant-1", email: "jane@example.com", verified: true },
    profile: { find: vi.fn().mockResolvedValue(profile) },
    documents: { list: vi.fn().mockResolvedValue([]) },
    postings: { findOpen: vi.fn(async (id: string) => ({ id, title: "Pastry Chef", requiredDocuments: [] })) },
    applications: store(),
    makeReferenceNumber: vi.fn().mockReturnValue("BR-2"),
    sendConfirmationEmail: vi.fn().mockResolvedValue(undefined),
    isCurrentEmployee: vi.fn().mockResolvedValue(false),
  }) as unknown as Parameters<typeof submitApplication>[1];

  test("the same Job Posting is refused on the server with the forfeited message", async () => {
    await application("Rejected");
    await offer(1, true);
    expect(await store().hasForfeitedOffer("applicant-1", "ats-1")).toBe(true);
    await expect(submitApplication({ jobPostingId: "ats-1", documentIds: [], consent: true }, deps())).rejects.toThrow(forfeitedOfferMessage);
  });

  test("a different Job Posting stays open to the Applicant", async () => {
    await application("Rejected");
    await offer(1, true);
    expect(await store().hasForfeitedOffer("applicant-1", "ats-2")).toBe(false);
    await expect(submitApplication({ jobPostingId: "ats-2", documentIds: [], consent: true }, deps())).resolves.toMatchObject({ referenceNumber: "BR-2" });
  });

  test("an ordinary earlier Application still says the Applicant has already applied", async () => {
    await application("Rejected");
    await offer(1, false);
    await expect(submitApplication({ jobPostingId: "ats-1", documentIds: [], consent: true }, deps())).rejects.toThrow("You have already applied to this Job Posting.");
  });

  test("the Job Posting page shows the message in place of the apply form", () => {
    const markup = renderToStaticMarkup(<ApplyCard jobPostingId="ats-1" requiredDocuments={["Résumé"]} access={{ kind: "forfeited" }} />);
    expect(markup).toContain(forfeitedOfferMessage);
    expect(markup).toContain('role="status"');
    expect(markup).not.toContain("<form");
    expect(markup).not.toContain("Submit application");
  });
});

describe("the start date HR changes", () => {
  test("My Application shows the changed date", async () => {
    await application("Hired");
    await offer();
    await client.query("insert into hrms_employees (offer_id, start_date) values (1, '2026-12-15')");
    expect((await read())?.startDate).toBe("2026-12-15");
  });

  test("an unchanged date is the Offer's own", async () => {
    await application("Hired");
    await offer();
    await client.query("insert into hrms_employees (offer_id, start_date) values (1, '2026-12-01')");
    expect((await read())?.startDate).toBe("2026-12-01");
  });

  test("with no Employee yet, or no HRMS table, it is the Offer's date", async () => {
    await application("Offer");
    await offer();
    expect((await read())?.startDate).toBe("2026-12-01");
    await client.exec("drop table hrms_employees");
    expect((await read())?.startDate).toBe("2026-12-01");
  });
});
