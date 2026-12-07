import crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ deletion: { runDormant: vi.fn(), erase: vi.fn(), applicantForReference: vi.fn() }, jobRun: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/careers/account-deletion-live", () => ({ liveAccountDeletion: () => mocks.deletion }));
vi.mock("@/lib/audit/record", () => ({ recordJobRun: mocks.jobRun, recordAudit: mocks.audit, processActor: (id: string, display_name: string) => ({ type: "system", id, display_name }) }));
import { GET } from "@/app/api/cron/careers-account-retention/route";
import { POST } from "@/app/api/hr-ats/accounts/erase/route";

const SECRET = "hmac-secret";
const signed = (body: unknown, secret = SECRET) => {
  const raw = JSON.stringify(body);
  return new Request("https://shop.test/api/hr-ats/accounts/erase", { method: "POST", body: raw, headers: { "X-HR-ATS-Signature": `sha256=${crypto.createHmac("sha256", secret).update(raw).digest("hex")}` } });
};
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("HR_ATS_WEBHOOK_SECRET", SECRET); vi.stubEnv("CRON_SECRET", "cron"); });

describe("the daily job route", () => {
  const call = (auth?: string) => GET(new Request("https://shop.test/api/cron/careers-account-retention", { headers: auth ? { authorization: auth } : {} }));
  it("refuses a call without the secret", async () => {
    expect((await call()).status).toBe(401); expect((await call("Bearer nope")).status).toBe(401);
    expect(mocks.deletion.runDormant).not.toHaveBeenCalled();
  });
  it("records one summary Audit Event with counts only", async () => {
    mocks.deletion.runDormant.mockResolvedValue({ deleted: 2, held: 1, pending: 0, documents: 3 });
    const response = await call("Bearer cron");
    expect(response.status).toBe(200);
    expect(mocks.jobRun).toHaveBeenCalledWith({ id: "careers-account-retention", name: "Careers account retention" }, "careers_account.purged", 2, expect.any(String), { documents: 3, held: 1, pending: 0 });
  });
  it("reports pending work as a failed run so the schedule shows it, and a Careers outage as 503", async () => {
    mocks.deletion.runDormant.mockResolvedValueOnce({ deleted: 0, held: 0, pending: 2, documents: 0 });
    expect((await call("Bearer cron")).status).toBe(500);
    mocks.deletion.runDormant.mockRejectedValueOnce(new Error("db down"));
    expect((await call("Bearer cron")).status).toBe(503);
  });
});

describe("the HRMS erase endpoint", () => {
  it("refuses an unsigned or wrongly signed request", async () => {
    expect((await POST(signed({ applicantId: "a" }, "wrong"))).status).toBe(401);
    expect((await POST(new Request("https://shop.test/x", { method: "POST", body: "{}" }))).status).toBe(401);
    expect(mocks.deletion.erase).not.toHaveBeenCalled();
  });
  it("refuses a body with neither or both identifiers", async () => {
    expect((await POST(signed({}))).status).toBe(400);
    expect((await POST(signed({ applicantId: "a", referenceNumber: "r" }))).status).toBe(400);
  });
  it("erases, answers counts and records the deletion without personal data", async () => {
    mocks.deletion.erase.mockResolvedValue({ status: "erased", documents: 2, applicationsKept: 1, alreadyErased: false });
    const response = await POST(signed({ applicantId: "a-1" }));
    expect(await response.json()).toEqual({ status: "erased", documents: 2, applicationsKept: 1, alreadyErased: false });
    const event = mocks.audit.mock.calls[0][0];
    expect(event).toMatchObject({ action: "careers_account.deleted_on_request", target: { id: "a-1" }, metadata: { count: 1, documents: 2, applications_kept: 1 } });
    expect(JSON.stringify(event)).not.toMatch(/@|\.pdf/);
  });
  it("resolves a reference number, and records nothing for a repeat", async () => {
    mocks.deletion.applicantForReference.mockResolvedValue("a-1");
    mocks.deletion.erase.mockResolvedValue({ status: "erased", documents: 0, applicationsKept: 0, alreadyErased: true });
    expect((await POST(signed({ referenceNumber: "REF-1" }))).status).toBe(200);
    expect(mocks.deletion.erase).toHaveBeenCalledWith("a-1");
    expect(mocks.audit).not.toHaveBeenCalled();
    mocks.deletion.applicantForReference.mockResolvedValue(null);
    expect(await (await POST(signed({ referenceNumber: "REF-2" }))).json()).toMatchObject({ status: "erased", alreadyErased: true });
  });
  it("answers 409 for a held Applicant and 202 pending for a failure, recording nothing", async () => {
    mocks.deletion.erase.mockResolvedValueOnce({ status: "held" });
    expect((await POST(signed({ applicantId: "a" }))).status).toBe(409);
    mocks.deletion.erase.mockResolvedValueOnce({ status: "pending", reason: "files" });
    const pending = await POST(signed({ applicantId: "a" }));
    expect(pending.status).toBe(202); expect(await pending.json()).toEqual({ status: "pending", reason: "files" });
    mocks.deletion.erase.mockRejectedValueOnce(new Error("db down"));
    expect((await POST(signed({ applicantId: "a" }))).status).toBe(202);
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});
