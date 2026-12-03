import { beforeEach, describe, expect, test, vi } from "vitest";

const allowAuthAttempt = vi.hoisted(() => vi.fn(async (_action: string) => true));
vi.mock("@/lib/customer/auth-rate-limit", () => ({ allowAuthAttempt, authRateLimitMessage: "Too many attempts." }));

import { cleanIdPhotoFields, IdPhotoReaderUnavailable, readIdPhotoWithModel } from "../lib/senior-pwd/id-photo-ai";
import { readSeniorPwdIdPhoto } from "../lib/senior-pwd/read-id-photo-action";

const now = new Date("2026-12-04T02:00:00Z");
const photo = { bytes: new Uint8Array([1, 2, 3]), mediaType: "image/jpeg" };
const answer = (fields: object) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(fields) }] } }] }));

describe("the ID reader that fills the Senior/PWD form", () => {
  test("keeps only what the form accepts", () => {
    expect(cleanIdPhotoFields({ idType: "pwd", idNumber: " 13-7404-000-0001234 ", expiresOn: "2028-10-16", noExpiryPrinted: false }, now))
      .toEqual({ idType: "pwd", idNumber: "13-7404-000-0001234", expiresOn: "2028-10-16", noExpiryPrinted: false });
    expect(cleanIdPhotoFields({ idType: "passport", idNumber: "NONE", expiresOn: "2020-01-01", noExpiryPrinted: "yes" }, now))
      .toEqual({ idType: null, idNumber: null, expiresOn: null, noExpiryPrinted: false });
    expect(cleanIdPhotoFields({ expiresOn: "2027-02-31" }, now).expiresOn).toBeNull();
    expect(cleanIdPhotoFields("nonsense", now)).toEqual({ idType: null, idNumber: null, expiresOn: null, noExpiryPrinted: false });
  });

  test("sends the photo to Gemini and reads its answer", async () => {
    const fetcher = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => answer({ idType: "senior", idNumber: "0458721", expiresOn: null, noExpiryPrinted: true }));
    const fields = await readIdPhotoWithModel(photo, { ASSISTANT_GEMINI_API_KEY: "key" }, fetcher as typeof fetch, now);
    expect(fields).toEqual({ idType: "senior", idNumber: "0458721", expiresOn: null, noExpiryPrinted: true });
    const [url, init] = fetcher.mock.calls[0];
    expect(String(url)).toContain("gemini-2.5-flash:generateContent");
    expect(JSON.parse(String(init?.body)).contents[0].parts[1].inlineData).toEqual({ mimeType: "image/jpeg", data: "AQID" });
  });

  test("prefers the ID reader's own key and model", async () => {
    const fetcher = vi.fn(async () => answer({ idType: null, idNumber: null, expiresOn: null, noExpiryPrinted: false }));
    await readIdPhotoWithModel(photo, { ID_READER_GEMINI_API_KEY: "own", ID_READER_GEMINI_MODEL: "gemini-x", ASSISTANT_GEMINI_API_KEY: "a" }, fetcher as typeof fetch, now);
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("gemini-x:generateContent");
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("own");
  });

  test("is unavailable with no key, a failed call or an answer it cannot read", async () => {
    await expect(readIdPhotoWithModel(photo, {}, vi.fn() as typeof fetch)).rejects.toBeInstanceOf(IdPhotoReaderUnavailable);
    await expect(readIdPhotoWithModel(photo, { ASSISTANT_GEMINI_API_KEY: "k" }, (async () => new Response("", { status: 500 })) as typeof fetch))
      .rejects.toBeInstanceOf(IdPhotoReaderUnavailable);
    await expect(readIdPhotoWithModel(photo, { ASSISTANT_GEMINI_API_KEY: "k" }, (async () => { throw new Error("down"); }) as typeof fetch))
      .rejects.toBeInstanceOf(IdPhotoReaderUnavailable);
    await expect(readIdPhotoWithModel(photo, { ASSISTANT_GEMINI_API_KEY: "k" },
      (async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "not json" }] } }] }))) as typeof fetch))
      .rejects.toBeInstanceOf(IdPhotoReaderUnavailable);
  });
});

describe("reading a chosen ID photo from the form", () => {
  beforeEach(() => {
    allowAuthAttempt.mockReset().mockResolvedValue(true);
    vi.unstubAllEnvs();
  });

  const form = (file: unknown) => { const data = new FormData(); if (file) data.set("photo", file as Blob); return data; };

  test("answers unavailable for a missing or wrong file, without counting an attempt", async () => {
    expect(await readSeniorPwdIdPhoto(form(null))).toEqual({ ok: false, unavailable: true });
    expect(await readSeniorPwdIdPhoto(form(new File(["x"], "id.gif", { type: "image/gif" })))).toEqual({ ok: false, unavailable: true });
    expect(allowAuthAttempt).not.toHaveBeenCalled();
  });

  test("answers unavailable when the address has read too many photos", async () => {
    allowAuthAttempt.mockResolvedValueOnce(false);
    vi.stubEnv("ASSISTANT_GEMINI_API_KEY", "k");
    expect(await readSeniorPwdIdPhoto(form(new File(["x"], "id.jpg", { type: "image/jpeg" })))).toEqual({ ok: false, unavailable: true });
    expect(allowAuthAttempt).toHaveBeenCalledWith("senior-pwd-read");
  });

  test("answers unavailable with no reader key, so the browser reads it instead", async () => {
    vi.stubEnv("ASSISTANT_GEMINI_API_KEY", "");
    vi.stubEnv("ID_READER_GEMINI_API_KEY", "");
    expect(await readSeniorPwdIdPhoto(form(new File(["x"], "id.png", { type: "image/png" })))).toEqual({ ok: false, unavailable: true });
  });
});
