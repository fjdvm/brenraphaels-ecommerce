import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({ session: vi.fn(), database: vi.fn(), suggest: vi.fn() }));
vi.mock("@/lib/careers/auth", () => ({ careersSession: mocks.session }));
vi.mock("@/lib/careers/db", () => ({ getCareersDatabase: mocks.database }));
vi.mock("@/lib/careers/resume-suggestions", async (original) => ({
  ...(await original<typeof import("@/lib/careers/resume-suggestions")>()),
  createHrmsResumeSuggestionGateway: () => ({ suggest: mocks.suggest }),
}));
import { createApplicantDocumentStore } from "@/lib/careers/documents";
import { suggestFromResume } from "@/app/(careers)/careers/(portal)/profile/resume-suggest-action";

let client: PGlite;
const add = (name: string, contentType: string, fileId: string, confirmed = true, applicant = "a-1") =>
  client.query("insert into applicant_documents (applicant_id, name, content_type, size, file_id, confirmed_at) values ($1,$2,$3,10,$4,$5)", [applicant, name, contentType, fileId, confirmed ? new Date() : null]);

beforeEach(async () => {
  client = new PGlite();
  await client.exec("create table applicant_profiles (applicant_id text primary key)");
  await client.exec("create table applicant_documents (id integer generated always as identity primary key, applicant_id text not null, name text not null, content_type text not null, size integer not null, file_id text unique, confirmed_at timestamptz, created_at timestamptz not null default now())");
  mocks.database.mockReturnValue(drizzle(client));
  mocks.session.mockResolvedValue({ userId: "a-1" });
  mocks.suggest.mockReset().mockResolvedValue({ workHistory: [], education: [], skills: ["Baking"], certifications: [] });
});
afterEach(async () => { await client.close(); });

test("the newest confirmed PDF, JPG or PNG is the résumé; unconfirmed, other kinds and other Applicants' files are never used", async () => {
  await client.exec("insert into applicant_profiles values ('a-1')");
  await add("old.pdf", "application/pdf", "file-old");
  await add("letter.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "file-docx");
  await add("new.png", "image/png", "file-new");
  await add("pending.pdf", "application/pdf", "file-pending", false);
  await add("theirs.pdf", "application/pdf", "file-theirs", true, "a-2");
  expect(await createApplicantDocumentStore(drizzle(client)).latestResumeFileId("a-1")).toBe("file-new");
  expect(await suggestFromResume()).toEqual({ suggestions: expect.objectContaining({ skills: ["Baking"] }) });
  expect(mocks.suggest).toHaveBeenCalledWith({ applicantId: "a-1", fileId: "file-new" });
});

test("needs a signed-in Applicant with a saved profile and a résumé, and asks HRMS for nothing otherwise", async () => {
  mocks.session.mockResolvedValueOnce(null);
  expect(await suggestFromResume()).toMatchObject({ message: expect.stringMatching(/sign in/i) });
  expect(await suggestFromResume()).toMatchObject({ message: expect.stringMatching(/Save your profile first/) });
  await client.exec("insert into applicant_profiles values ('a-1')");
  expect(await suggestFromResume()).toMatchObject({ message: expect.stringMatching(/Upload a résumé/) });
  expect(mocks.suggest).not.toHaveBeenCalled();
});

test("HRMS failing leaves one plain line", async () => {
  await client.exec("insert into applicant_profiles values ('a-1')");
  await add("cv.pdf", "application/pdf", "file-1");
  mocks.suggest.mockRejectedValue(new Error("HRMS answered 503"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await suggestFromResume()).toEqual({ message: "Suggestions aren't available right now. You can fill in your profile yourself." });
});
