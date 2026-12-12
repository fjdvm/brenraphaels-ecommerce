import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const { requestHeaders, resendCustomerVerification } = vi.hoisted(() => ({
  requestHeaders: new Headers(),
  resendCustomerVerification: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: async () => requestHeaders }));
vi.mock("@/lib/db", () => ({ getDatabase: () => ({}) }));

vi.mock("@/lib/customer/email-verification", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/customer/email-verification")>()),
  resendCustomerVerification,
}));
vi.mock("@/lib/customer/verification-resend-store", () => ({
  createVerificationResendStore: () => ({ claimResend: async () => true }),
}));
vi.mock("@/lib/neon-auth/server", () => ({
  neonAuth: {},
  neonPasswordResetAuth: {},
  neonVerificationAuth: {},
}));

import { resendVerificationEmail } from "@/app/(site)/verify-email/actions";

function tokenForm() {
  const form = new FormData();
  form.set("cf-turnstile-response", "XXXX.DUMMY.TOKEN.XXXX");
  return form;
}

function validForm() {
  const form = tokenForm();
  form.set("email", "jane@example.com");
  return form;
}

const resend = (form: FormData) => resendVerificationEmail({}, form);
const sent = { message: "If that email needs verification, we sent a new link." };
const tooMany = "Too many attempts. Please try again in 10 minutes.";

let address = 0;

// Google is the only way into the shop (2026-12-13); the verification resend is the one customer email action left,
// for links from before then.
describe("verification resend action", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  beforeEach(() => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "1x0000000000000000000000000000000AA");
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => Response.json({ success: true })));
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-09T00:00:00Z"));
    requestHeaders.set("x-forwarded-for", `203.0.113.${++address}`);
    requestHeaders.delete("x-real-ip");
    resendCustomerVerification.mockReset();
    resendCustomerVerification.mockResolvedValue("sent");
  });

  test("refuses a missing token before any work", async () => {
    await expect(resend(new FormData())).resolves.toEqual({
      message: "Please complete the security check and try again.",
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(resendCustomerVerification).not.toHaveBeenCalled();
  });

  test("refuses invalid tokens and verification outages", async () => {
    for (const failure of [
      () => Promise.resolve(Response.json({ success: false })),
      () => Promise.resolve(Response.json({ success: "true" })),
      () => Promise.resolve(new Response("bad gateway", { status: 502 })),
      () => Promise.resolve(new Response("invalid json")),
      () => Promise.reject(new Error("network unavailable")),
    ]) {
      vi.mocked(fetch).mockImplementationOnce(failure);
      await expect(resend(validForm())).resolves.toEqual({
        message: "Please complete the security check and try again.",
      });
    }
    expect(resendCustomerVerification).not.toHaveBeenCalled();
    const [, request] = vi.mocked(fetch).mock.calls[0];
    expect(String(request?.body)).toContain("secret=1x0000000000000000000000000000000AA");
    expect(String(request?.body)).toContain("response=XXXX.DUMMY.TOKEN.XXXX");
    expect(request?.cache).toBe("no-store");
  });

  test("rejects an invalid email before sending", async () => {
    await expect(resend(tokenForm())).resolves.toEqual({ message: "Enter a valid email address." });
    expect(resendCustomerVerification).not.toHaveBeenCalled();
  });

  test("refuses attempt six and permits attempts after ten minutes", async () => {
    for (let attempt = 0; attempt < 5; attempt++) expect(await resend(validForm())).toEqual(sent);
    expect(await resend(validForm())).toEqual({ message: tooMany });
    vi.advanceTimersByTime(10 * 60 * 1000);
    expect(await resend(validForm())).toEqual(sent);
  });

  test("spoofed forwarded prefixes cannot bypass the address limit", async () => {
    const trusted = requestHeaders.get("x-forwarded-for");
    for (let attempt = 0; attempt < 6; attempt++) {
      requestHeaders.set("x-forwarded-for", `198.51.100.${attempt}, ${trusted}`);
      const result = await resend(validForm());
      expect(result).toEqual(attempt < 5 ? sent : { message: tooMany });
    }
  });

  test("another address has its own limit", async () => {
    for (let attempt = 0; attempt < 5; attempt++) await resend(validForm());
    expect(await resend(validForm())).toEqual({ message: tooMany });
    requestHeaders.set("x-forwarded-for", "192.0.2.123");
    expect(await resend(validForm())).toEqual(sent);
  });

  test("missing or invalid forwarded addresses cannot rotate x-real-ip to bypass the limit", async () => {
    for (let attempt = 0; attempt < 6; attempt++) {
      if (attempt % 2) requestHeaders.set("x-forwarded-for", "invalid");
      else requestHeaders.delete("x-forwarded-for");
      requestHeaders.set("x-real-ip", `198.51.100.${attempt}`);
      const result = await resend(validForm());
      expect(result).toEqual(attempt < 5 ? sent : { message: tooMany });
    }
  });
});
