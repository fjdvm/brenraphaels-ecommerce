import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAccountDeletion } from "@/lib/careers/account-deletion";
import { accountCutoff, accountRetentionYears } from "@/lib/careers/account-retention";
import { gatewayFileRemoval } from "@/lib/careers/file-removal";

let client: PGlite;
const NOW = new Date("2026-12-07T00:00:00Z");
const removed: string[] = [];
const logins: string[] = [];
let failFile: string | null = null;
let failLogin = false;

const deps = () => ({
  now: () => NOW,
  files: { remove: async (id: string) => { if (id === failFile) throw new Error("down"); removed.push(id); } },
  removeLogin: async (id: string) => { if (failLogin) throw new Error("down"); logins.push(id); },
});
const deletion = () => createAccountDeletion(drizzle(client), deps());

async function account(id: string, updated: string, files: string[] = []) {
  await client.query(`insert into applicant_profiles (applicant_id, full_name, email, phone, updated_at) values ($1, 'Ana Cruz', $2, '0917', $3)`, [id, `${id}@example.test`, updated]);
  await client.query(`insert into applicant_education (applicant_id, school, qualification) values ($1, 'School', 'BS')`, [id]);
  await client.query(`insert into applicant_work_history (applicant_id, employer, title) values ($1, 'Shop', 'Cook')`, [id]);
  for (const file of files) await client.query(`insert into applicant_documents (applicant_id, name, content_type, size, file_id) values ($1, 'cv.pdf', 'application/pdf', 1, $2)`, [id, file]);
}
async function application(id: string, applicant: string, created: string) {
  await client.query(`insert into applications (applicant_id, job_posting_id, reference_number, status, profile_snapshot, documents_snapshot, consented_at, created_at) values ($1, $2, $3, 'Rejected', '{}', '[]', now(), $4)`, [applicant, `job-${id}`, `REF-${id}`, created]);
}
const count = async (table: string, where = "true") => Number((await client.query<{ n: string }>(`select count(*) n from ${table} where ${where}`)).rows[0].n);

beforeEach(async () => {
  removed.length = 0; logins.length = 0; failFile = null; failLogin = false;
  client = new PGlite();
  await client.exec(`
    create table applicant_profiles (applicant_id text primary key, full_name text not null, email text not null unique, phone text, location text, summary text, skills text not null default '', job_alerts_opt_in boolean not null default false, updated_at timestamptz not null default now());
    create table applicant_education (id integer generated always as identity primary key, applicant_id text not null references applicant_profiles(applicant_id) on delete cascade, school text not null, qualification text not null, field_of_study text, started_on text, completed_on text);
    create table applicant_work_history (id integer generated always as identity primary key, applicant_id text not null references applicant_profiles(applicant_id) on delete cascade, employer text not null, title text not null, started_on text, ended_on text, description text);
    create table applicant_documents (id integer generated always as identity primary key, applicant_id text not null references applicant_profiles(applicant_id) on delete cascade, name text not null, content_type text not null, size integer not null, file_id text unique, confirmed_at timestamptz, created_at timestamptz not null default now());
    create table applications (id integer generated always as identity primary key, applicant_id text not null references applicant_profiles(applicant_id) on delete cascade, job_posting_id text not null, reference_number text not null unique, status text not null, profile_snapshot jsonb not null, documents_snapshot jsonb not null, consented_at timestamptz not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique (applicant_id, job_posting_id));
  `);
});
afterEach(async () => { await client.close(); });

describe("the dormant-account job", () => {
  it("deletes accounts idle past the period, with their files and login, and keeps recent ones", async () => {
    await account("old", "2024-01-01T00:00:00Z", ["f1", "f2"]);
    await account("new", "2026-06-01T00:00:00Z", ["f3"]);
    await account("recent-app", "2023-01-01T00:00:00Z"); await application("1", "recent-app", "2026-01-01T00:00:00Z");

    expect(await deletion().runDormant()).toEqual({ deleted: 1, held: 0, pending: 0, documents: 2 });
    expect(removed.sort()).toEqual(["f1", "f2"]);
    expect(logins).toEqual(["old"]);
    expect(await count("applicant_profiles", "applicant_id = 'old'")).toBe(0);
    expect(await count("applicant_documents", "applicant_id = 'old'")).toBe(0);
    expect(await count("applicant_profiles")).toBe(2);
  });

  it("treats an account whose last Application is old as dormant, keeping the Application on a blanked profile", async () => {
    await account("old-app", "2023-01-01T00:00:00Z"); await application("2", "old-app", "2024-02-01T00:00:00Z");

    expect(await deletion().runDormant()).toMatchObject({ deleted: 1 });
    expect(await count("applications")).toBe(1);
    const { rows } = await client.query<{ full_name: string; email: string; phone: string | null }>(`select full_name, email, phone from applicant_profiles`);
    expect(rows).toEqual([{ full_name: "[removed]", email: "removed-old-app@removed.invalid", phone: null }]);
    expect(await count("applicant_education")).toBe(0);
    expect(await deletion().findDormant()).toEqual([]);
  });

  it("is repeat-safe: a second run finds nothing to do", async () => {
    await account("old", "2024-01-01T00:00:00Z", ["f1"]);
    await deletion().runDormant();
    expect(await deletion().runDormant()).toEqual({ deleted: 0, held: 0, pending: 0, documents: 0 });
  });

  it("leaves a failed account whole and pending, finishes it on the next run, and lets the others proceed", async () => {
    await account("a", "2024-01-01T00:00:00Z", ["bad"]); await account("b", "2024-01-02T00:00:00Z", ["good"]);
    failFile = "bad";
    expect(await deletion().runDormant()).toEqual({ deleted: 1, held: 0, pending: 1, documents: 1 });
    expect(await count("applicant_profiles", "applicant_id = 'a'")).toBe(1);
    expect(await count("applicant_documents", "applicant_id = 'a'")).toBe(1);
    failFile = null;
    expect(await deletion().runDormant()).toMatchObject({ deleted: 1, pending: 0 });
    expect(await count("applicant_profiles")).toBe(0);
  });

  it("keeps the account when the login cannot be removed", async () => {
    await account("a", "2024-01-01T00:00:00Z", ["f1"]);
    failLogin = true;
    expect(await deletion().runDormant()).toMatchObject({ deleted: 0, pending: 1 });
    expect(await count("applicant_profiles")).toBe(1);
  });
});

describe("erasing one account on request", () => {
  it("erases regardless of age, reports counts, and answers repeats", async () => {
    await account("x", "2026-12-01T00:00:00Z", ["f1"]);
    expect(await deletion().erase("x")).toEqual({ status: "erased", documents: 1, applicationsKept: 0, alreadyErased: false });
    expect(await deletion().erase("x")).toEqual({ status: "erased", documents: 0, applicationsKept: 0, alreadyErased: true });
    expect(logins).toEqual(["x"]);
  });

  it("finds the account behind an Application reference", async () => {
    await account("x", "2026-12-01T00:00:00Z"); await application("9", "x", "2026-12-01T00:00:00Z");
    expect(await deletion().applicantForReference("REF-9")).toBe("x");
    expect(await deletion().applicantForReference("nope")).toBeNull();
    expect(await deletion().erase("x")).toMatchObject({ status: "erased", applicationsKept: 1 });
  });

  it("never deletes a held Applicant, in the job or on request, and deletes once the hold is lifted", async () => {
    await account("h", "2023-01-01T00:00:00Z", ["f1"]); await application("5", "h", "2023-01-01T00:00:00Z");
    await client.exec(`create table hrms_retention_holds (id bigserial primary key, subject_kind text not null, subject_id text not null, lifted_at timestamptz)`);
    await client.exec(`insert into hrms_retention_holds (subject_kind, subject_id) values ('applicant', '1')`);

    expect(await deletion().erase("h")).toEqual({ status: "held" });
    expect(await deletion().runDormant()).toEqual({ deleted: 0, held: 1, pending: 0, documents: 0 });
    expect(removed).toEqual([]); expect(logins).toEqual([]);
    expect(await count("applicant_documents")).toBe(1);

    await client.exec(`update hrms_retention_holds set lifted_at = now()`);
    expect(await deletion().erase("h")).toMatchObject({ status: "erased", documents: 1 });
  });
});

describe("retention period and file removal", () => {
  it("defaults to 2 years and accepts a whole number of years", () => {
    expect(accountRetentionYears({})).toBe(2);
    expect(accountRetentionYears({ CAREERS_ACCOUNT_RETENTION_YEARS: "3" })).toBe(3);
    expect(accountRetentionYears({ CAREERS_ACCOUNT_RETENTION_YEARS: "0" })).toBe(2);
    expect(accountRetentionYears({ CAREERS_ACCOUNT_RETENTION_YEARS: "abc" })).toBe(2);
    expect(accountCutoff(new Date("2026-12-07T00:00:00Z"), 2).toISOString()).toBe("2024-12-07T00:00:00.000Z");
  });

  it("treats an absent file as removed and any other failure as an error", async () => {
    const send = vi.fn().mockResolvedValueOnce(new Response(null, { status: 204 })).mockResolvedValueOnce(new Response(null, { status: 404 })).mockResolvedValueOnce(new Response(null, { status: 500 }));
    const files = gatewayFileRemoval({ baseUrl: "https://gw.test/", callerKey: "k", fetch: send });
    await files.remove("a"); await files.remove("b");
    await expect(files.remove("c")).rejects.toThrow("HTTP 500");
    expect(send.mock.calls[0][0]).toBe("https://gw.test/files/a");
    expect(send.mock.calls[0][1]).toMatchObject({ method: "DELETE", headers: { Authorization: "Bearer k" } });
    await expect(gatewayFileRemoval({ baseUrl: "", callerKey: "" }).remove("x")).rejects.toThrow("not configured");
  });
});

describe("an Applicant deleting their own account (Settings)", () => {
  async function applicationWith(id: string, applicant: string, status: string) {
    await client.query(`insert into applications (applicant_id, job_posting_id, reference_number, status, profile_snapshot, documents_snapshot, consented_at) values ($1, $2, $3, $4, '{}', '[]', now())`, [applicant, `job-${id}`, `REF-${id}`, status]);
  }

  it("is refused while an Application is in progress, listing it, and changes nothing", async () => {
    await account("ana", "2026-11-01T00:00:00Z", ["f1"]);
    await applicationWith("1", "ana", "Interview");
    await applicationWith("2", "ana", "Rejected");
    expect(await deletion().deleteOwn("ana")).toEqual({ status: "blocked", applications: [{ referenceNumber: "REF-1", status: "Interview" }] });
    expect(removed).toEqual([]);
    expect(logins).toEqual([]);
    expect(await count("applicant_education", "applicant_id = 'ana'")).toBe(1);
  });

  it("erases the account when every Application is over, keeping those for HR on a blanked profile", async () => {
    await account("ana", "2026-11-01T00:00:00Z", ["f1"]);
    await applicationWith("1", "ana", "Hired");
    await applicationWith("2", "ana", "Withdrawn");
    expect(await deletion().deleteOwn("ana")).toEqual({ status: "erased", documents: 1, applicationsKept: 2, alreadyErased: false });
    expect(removed).toEqual(["f1"]);
    expect(logins).toEqual(["ana"]);
    const { rows } = await client.query<{ full_name: string }>(`select full_name from applicant_profiles`);
    expect(rows).toEqual([{ full_name: "[removed]" }]);
  });

  it("removes the login of an account that never saved a profile", async () => {
    expect(await deletion().deleteOwn("login-only")).toMatchObject({ status: "erased", alreadyErased: true });
    expect(logins).toEqual(["login-only"]);
  });

  it("reports pending when the login cannot be removed, so the Applicant can try again", async () => {
    failLogin = true;
    expect(await deletion().deleteOwn("login-only")).toEqual({ status: "pending", reason: "login" });
  });
});
