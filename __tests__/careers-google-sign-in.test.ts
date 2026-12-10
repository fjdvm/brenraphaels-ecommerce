import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  process: vi.fn(),
  social: vi.fn(),
  getSession: vi.fn(),
  redirect: vi.fn((url: string) => { throw new Error(`NEXT_REDIRECT ${url}`); }),
}));

vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("next/headers", () => ({ cookies: async () => ({ set: vi.fn() }), headers: async () => new Headers() }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("@neondatabase/auth/server", () => ({
  processAuthMiddleware: mocks.process,
  createAuthServer: () => ({ signIn: { social: mocks.social }, getSession: mocks.getSession }),
}));

import { startApplicantGoogle } from "@/app/(careers)/careers/(auth)/google/actions";
import { GET } from "@/app/(careers)/careers/auth/google/callback/route";
import { careersGoogleAuth } from "@/lib/careers/auth";
import { scopeCookieToCareers } from "@/lib/careers/google-sign-in";
import { NextRequest } from "next/server";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://shop.example");
  vi.stubEnv("CAREERS_NEON_AUTH_BASE_URL", "https://careers-auth.example/neondb/auth");
  vi.stubEnv("CAREERS_NEON_AUTH_COOKIE_SECRET", "x".repeat(32));
});
afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); });

// The container's own address, as Azure hands the request to the app.
const callback = (query: string, cookie = "") =>
  new NextRequest(`http://0.0.0.0:3000/careers/auth/google/callback${query}`, { headers: cookie ? { cookie } : {} });

describe("Applicant session cookies stay under /careers", () => {
  test("a root-path cookie is moved to /careers, keeping its other attributes", () => {
    expect(scopeCookieToCareers("__Secure-neon-auth.session_token=abc; Path=/; HttpOnly; Secure; SameSite=Lax"))
      .toBe("__Secure-neon-auth.session_token=abc; HttpOnly; Secure; SameSite=Lax; Path=/careers");
    expect(scopeCookieToCareers("__Secure-neon-auth.session_data=d; Max-Age=300"))
      .toBe("__Secure-neon-auth.session_data=d; Max-Age=300; Path=/careers");
  });

  test("the exchange reads only Careers' cookies and rescopes what it sets", async () => {
    mocks.process.mockResolvedValue({ action: "redirect_oauth", redirectUrl: new URL("http://0.0.0.0:3000/careers/auth/google/callback"), cookies: ["__Secure-neon-auth.session_token=new; Path=/"] });
    // The browser sends the /careers cookie before the Customer's root cookie of the same name.
    const result = await careersGoogleAuth.exchange(callback("?neon_auth_session_verifier=v1", "__Secure-neon-auth.session_challenge=careers; __Secure-neon-auth.session_challenge=shop; other=1"));
    const sent = mocks.process.mock.calls[0][0] as { request: Request; baseUrl: string };
    expect(sent.request.headers.get("cookie")).toBe("__Secure-neon-auth.session_challenge=careers");
    expect(sent.baseUrl).toBe("https://careers-auth.example/neondb/auth");
    expect(result?.cookies).toEqual(["__Secure-neon-auth.session_token=new; Path=/careers"]);
  });
});

describe("Continue with Google on Careers", () => {
  test("starts at Google with the Careers callback", async () => {
    mocks.social.mockResolvedValue({ data: { url: "https://careers-auth.example/neondb/auth/sign-in/social/init?x=1" }, error: null });
    await expect(startApplicantGoogle()).rejects.toThrow("NEXT_REDIRECT https://careers-auth.example/neondb/auth/sign-in/social/init?x=1");
    expect(mocks.social).toHaveBeenCalledWith({
      provider: "google",
      callbackURL: "https://shop.example/careers/auth/google/callback",
      errorCallbackURL: "https://shop.example/careers/signin?error=google",
      disableRedirect: true,
    });
  });

  test("says so in plain words when Neon Auth cannot start it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.social.mockResolvedValue({ data: null, error: { message: "Invalid origin" } });
    await expect(startApplicantGoogle()).resolves.toEqual({ message: "We couldn't reach Google right now. Please try again, or use your email." });
  });
});

describe("the Careers Google callback", () => {
  test("swaps the verifier for /careers cookies and comes back on the public address", async () => {
    mocks.process.mockResolvedValue({ action: "redirect_oauth", redirectUrl: new URL("http://0.0.0.0:3000/careers/auth/google/callback"), cookies: ["__Secure-neon-auth.session_token=abc; Path=/"] });
    const response = await GET(callback("?neon_auth_session_verifier=v1", "__Secure-neon-auth.session_challenge=c"));
    expect(response.headers.get("location")).toBe("https://shop.example/careers/auth/google/callback");
    expect(response.headers.getSetCookie()).toEqual(["__Secure-neon-auth.session_token=abc; Path=/careers"]);
  });

  test("a verifier that cannot be exchanged ends on Careers sign-in with the Google message", async () => {
    mocks.process.mockResolvedValue({ action: "allow" });
    const response = await GET(callback("?neon_auth_session_verifier=v1"));
    expect(response.headers.get("location")).toBe("https://shop.example/careers/signin?error=google");
  });

  test("a signed-in Applicant goes to their profile", async () => {
    mocks.getSession.mockResolvedValue({ data: { user: { id: "a-1", email: "ana@example.com", name: "Ana", emailVerified: true } } });
    const response = await GET(callback(""));
    expect(response.headers.get("location")).toBe("https://shop.example/careers/profile");
  });

  test("no session means Google did not finish", async () => {
    mocks.getSession.mockResolvedValue({ data: null });
    const response = await GET(callback(""));
    expect(response.headers.get("location")).toBe("https://shop.example/careers/signin?error=google");
  });
});
