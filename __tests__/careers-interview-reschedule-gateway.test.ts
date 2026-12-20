import { describe, expect, it, vi } from "vitest";
import { createHrmsRescheduleGateway, RescheduleRefusal } from "@/lib/careers/interview-reschedule-gateway";
import { requestReschedule } from "@/lib/careers/interview-reschedule";

const env = { HRMS_URL: "https://hrms.test/", CAREERS_CALLER_KEY: "k" };
const input = { applicantId: "a1", referenceNumber: "BR-20990101-ABCD1234", preferredAt: new Date("2099-01-05T02:00:00Z"), note: "hi" };
const reply = (status: number, body: unknown = {}) => vi.fn().mockImplementation(async () => (status === 204 ? new Response(null, { status }) : new Response(JSON.stringify(body), { status })));

describe("HRMS reschedule gateway", () => {
  it("posts the request with the caller key", async () => {
    const fetch = reply(204);
    await createHrmsRescheduleGateway({ env, fetch }).request(input);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("https://hrms.test/api/careers/interviews/reschedule-request");
    expect(init.headers.authorization).toBe("Bearer k");
    expect(JSON.parse(init.body)).toEqual({ applicantId: "a1", referenceNumber: input.referenceNumber, preferredAt: "2099-01-05T02:00:00.000Z", note: "hi" });
  });

  it("turns HRMS's refusal into words the Applicant sees", async () => {
    const gateway = createHrmsRescheduleGateway({ env, fetch: reply(409, { message: "You have already asked to move this interview." }) });
    await expect(gateway.request(input)).rejects.toBeInstanceOf(RescheduleRefusal);
    const outcome = await requestReschedule({ applicantId: "a1", referenceNumber: input.referenceNumber, date: "2099-01-05", time: "10:00", note: "" }, { enabled: true, gateway, now: new Date("2099-01-01") });
    expect(outcome).toEqual({ ok: false, message: "You have already asked to move this interview." });
  });

  it("keeps a generic retry message for other failures", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const gateway = createHrmsRescheduleGateway({ env, fetch: reply(503) });
    const outcome = await requestReschedule({ applicantId: "a1", referenceNumber: input.referenceNumber, date: "2099-01-05", time: "10:00", note: "" }, { enabled: true, gateway, now: new Date("2099-01-01") });
    expect(outcome).toEqual({ ok: false, message: "We couldn't send your request. Try again." });
  });
});
