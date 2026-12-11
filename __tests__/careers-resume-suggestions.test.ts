import { afterEach, describe, expect, test, vi } from "vitest";

import { createHrmsResumeSuggestionGateway, parseSuggestions, type ResumeSuggestions } from "@/lib/careers/resume-suggestions";
import { nothingToSuggestMessage, requestResumeSuggestions, suggestionsUnavailableMessage } from "@/lib/careers/resume-suggest";

const env = { HRMS_URL: "https://hrms.example.test/", CAREERS_CALLER_KEY: "caller-key" };
const reply = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
const good = {
  ok: true,
  suggestions: {
    summary: "  I am a cashier with five years of retail experience.  ",
    workHistory: [{ employer: "Jollibee", jobTitle: "Cashier", started: "2022-01", ended: "2023-06", description: "Handled orders." }, { employer: "", jobTitle: "x", started: "2020-01" }],
    education: [{ school: "PUP", qualification: "BS Accountancy", fieldOfStudy: null, started: "2016", completed: "2020" }],
    skills: ["Cash handling", 7],
    certifications: ["Food Handler Certificate"],
    name: "Not a field", email: "a@b.test",
  },
};

afterEach(() => vi.restoreAllMocks());

describe("HRMS résumé-suggestion gateway", () => {
  test("posts the Applicant id and file id to HRMS's endpoint with the caller key, and returns only the fixed fields", async () => {
    const fetch = reply(200, good);
    const result = await createHrmsResumeSuggestionGateway({ env, fetch }).suggest({ applicantId: "applicant-1", fileId: "file-9" });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://hrms.example.test/api/careers/resume-prefill");
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer caller-key");
    expect(JSON.parse(init.body as string)).toEqual({ applicantId: "applicant-1", fileId: "file-9" });
    expect(Object.keys(result).sort()).toEqual(["certifications", "education", "skills", "summary", "workHistory"]);
    expect(result.summary).toBe("I am a cashier with five years of retail experience.");
    expect(result.workHistory).toHaveLength(1);
    expect(result.skills).toEqual(["Cash handling"]);
    expect(JSON.stringify(result)).not.toContain("a@b.test");
  });

  test("a refusal, an outage or an unconfigured HRMS throws and sends nothing it should not", async () => {
    for (const status of [401, 404, 409, 422, 503]) {
      await expect(createHrmsResumeSuggestionGateway({ env, fetch: reply(status, { error: "x", message: "m" }) }).suggest({ applicantId: "a", fileId: "f" })).rejects.toThrow(`HRMS answered ${status}`);
    }
    const fetch = reply(200, good);
    for (const missing of [{}, { HRMS_URL: "https://hrms.example.test" }, { CAREERS_CALLER_KEY: "k" }]) {
      await expect(createHrmsResumeSuggestionGateway({ env: missing, fetch }).suggest({ applicantId: "a", fileId: "f" })).rejects.toThrow("not configured");
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  test("an unreadable reply is no suggestions", () => {
    expect(parseSuggestions(null)).toEqual({ summary: null, workHistory: [], education: [], skills: [], certifications: [] });
    expect(parseSuggestions({ suggestions: "no" })).toEqual({ summary: null, workHistory: [], education: [], skills: [], certifications: [] });
  });
});

describe("asking for suggestions", () => {
  const suggestions: ResumeSuggestions = { summary: null, workHistory: [], education: [], skills: ["Baking"], certifications: [] };
  const deps = (over: Partial<Parameters<typeof requestResumeSuggestions>[1]> = {}) => ({ resumeFileId: async () => "file-1", gateway: { suggest: vi.fn(async () => suggestions) }, ...over });

  test("returns the suggestions for the newest résumé", async () => {
    const d = deps();
    expect(await requestResumeSuggestions("applicant-1", d)).toEqual({ ok: true, suggestions });
    expect(d.gateway.suggest).toHaveBeenCalledWith({ applicantId: "applicant-1", fileId: "file-1" });
  });

  test("without a résumé it asks for one and calls nothing", async () => {
    const d = deps({ resumeFileId: async () => null });
    expect(await requestResumeSuggestions("a", d)).toMatchObject({ ok: false, message: expect.stringMatching(/Upload a résumé/) });
    expect(d.gateway.suggest).not.toHaveBeenCalled();
  });

  test("an empty answer says there was nothing to suggest", async () => {
    const d = deps({ gateway: { suggest: async () => ({ summary: null, workHistory: [], education: [], skills: [], certifications: [] }) } });
    expect(await requestResumeSuggestions("a", d)).toEqual({ ok: false, message: nothingToSuggestMessage });
  });

  test("slow, unreachable, off or over a limit is one plain line, and nothing about the résumé is logged", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const failure of [new Error("HRMS answered 503"), new DOMException("timed out", "TimeoutError"), new TypeError("fetch failed")]) {
      expect(await requestResumeSuggestions("a", deps({ gateway: { suggest: async () => { throw failure; } } }))).toEqual({ ok: false, message: suggestionsUnavailableMessage });
    }
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).not.toContain("file-1");
    expect(logged).not.toContain("applicant");
  });
});
