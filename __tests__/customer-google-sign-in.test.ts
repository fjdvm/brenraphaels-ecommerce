import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  exchange: vi.fn(),
  start: vi.fn(),
  signOut: vi.fn(),
  isDeleted: vi.fn(),
  findCustomer: vi.fn(),
  audit: vi.fn(),
  redirect: vi.fn((url: string) => { throw new Error(`NEXT_REDIRECT ${url}`); }),
}));

vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/db", () => ({ getDatabase: () => ({}) }));
vi.mock("@/lib/neon-auth/server", () => ({
  getVisitorSession: mocks.session,
  neonGoogleAuth: { exchange: mocks.exchange, start: mocks.start },
  signOutVisitor: mocks.signOut,
}));
vi.mock("@/lib/customer/delete-account", () => ({ isDeletedCustomerEmail: mocks.isDeleted }));
vi.mock("@/lib/customer/visitor-store", () => ({ createVisitorStore: () => ({ findCustomer: mocks.findCustomer }) }));
vi.mock("@/lib/audit/record", () => ({ recordCustomerAudit: mocks.audit }));

import { startGoogle } from "@/app/(auth)/(signed-out)/google/actions";
import { GET } from "@/app/auth/google/callback/route";
import { decideRouteAccess } from "@/lib/auth/route-access";
import { decideGoogleLanding, googleUrls } from "@/lib/customer/google-sign-in";
import { NextRequest } from "next/server";

afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); });
beforeEach(() => { vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://shop.example"); });

const session = { userId: "user-1", email: "Jane@Example.com", fullName: "Jane Doe" };
const store = (customer?: { fullName: string }) => ({ findCustomer: async () => customer as never });
// The container's own address, as Azure hands the request to the app.
const callback = (query: string, cookie = "") =>
  new NextRequest(`http://0.0.0.0:3000/auth/google/callback${query}`, { headers: cookie ? { cookie } : {} });

describe("where Google lands a Customer", () => {
  test("no session means Google did not finish", async () => {
    await expect(decideGoogleLanding(null, "/cart", { visitorStore: store(), isDeleted: async () => false }))
      .resolves.toEqual({ kind: "failed", to: "/signin?error=google" });
  });

  test("a closed account is refused, checked by the lowercased email", async () => {
    const isDeleted = vi.fn(async () => true);
    await expect(decideGoogleLanding(session, null, { visitorStore: store({ fullName: "Jane Doe" }), isDeleted }))
      .resolves.toEqual({ kind: "deleted", to: "/signin?error=deleted" });
    expect(isDeleted).toHaveBeenCalledWith("jane@example.com");
  });

  test("a new Google login goes to Complete profile", async () => {
    await expect(decideGoogleLanding(session, "/cart", { visitorStore: store(), isDeleted: async () => false }))
      .resolves.toEqual({ kind: "new", userId: "user-1", to: "/complete-profile" });
  });

  test("an existing Customer (linked by email) goes where they were going, never off-site", async () => {
    const deps = { visitorStore: store({ fullName: "Jane Doe" }), isDeleted: async () => false };
    await expect(decideGoogleLanding(session, "/cart", deps)).resolves.toMatchObject({ kind: "customer", userId: "user-1", to: "/cart" });
    await expect(decideGoogleLanding(session, "//evil.example", deps)).resolves.toMatchObject({ to: "/profile/orders" });
    await expect(decideGoogleLanding(session, "/signin", deps)).resolves.toMatchObject({ to: "/profile/orders" });
  });

  test("the callback and error URLs keep only a safe next", () => {
    expect(googleUrls("https://shop.example", "/products/ube?x=1")).toEqual({
      callbackURL: "https://shop.example/auth/google/callback?next=%2Fproducts%2Fube%3Fx%3D1",
      errorCallbackURL: "https://shop.example/signin?error=google&next=%2Fproducts%2Fube%3Fx%3D1",
    });
    expect(googleUrls("https://shop.example", "https://evil.example")).toEqual({
      callbackURL: "https://shop.example/auth/google/callback",
      errorCallbackURL: "https://shop.example/signin?error=google",
    });
  });
});

describe("Continue with Google", () => {
  test("starts at Google with the shop's callback", async () => {
    mocks.start.mockResolvedValue("https://accounts.google.com/o/oauth2/auth?x=1");
    const form = new FormData();
    form.set("next", "/cart");
    await expect(startGoogle({}, form)).rejects.toThrow("NEXT_REDIRECT https://accounts.google.com/o/oauth2/auth?x=1");
    expect(mocks.start).toHaveBeenCalledWith({
      callbackURL: "https://shop.example/auth/google/callback?next=%2Fcart",
      errorCallbackURL: "https://shop.example/signin?error=google&next=%2Fcart",
    });
  });

  test("says so in plain words when Neon Auth cannot start it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.start.mockRejectedValue(new Error("Invalid origin"));
    await expect(startGoogle({}, new FormData())).resolves.toEqual({ message: "We couldn't reach Google right now. Please try again, or use your email." });
  });
});

describe("the Google callback route", () => {
  test("swaps the verifier for the session cookies and comes back without it, on the public address", async () => {
    // Behind Azure the request (and so the SDK's redirect) carries the container's own address.
    mocks.exchange.mockResolvedValue({ redirectUrl: new URL("http://0.0.0.0:3000/auth/google/callback?next=%2Fcart"), cookies: ["__Secure-neon-auth.session_token=abc; Path=/"] });
    const response = await GET(callback("?next=%2Fcart&neon_auth_session_verifier=v1", "__Secure-neon-auth.session_challenge=c"));
    expect(response.headers.get("location")).toBe("https://shop.example/auth/google/callback?next=%2Fcart");
    expect(response.headers.getSetCookie()).toEqual(["__Secure-neon-auth.session_token=abc; Path=/"]);
    expect(mocks.session).not.toHaveBeenCalled();
  });

  test("a verifier that cannot be exchanged ends on sign-in with the Google message", async () => {
    mocks.exchange.mockResolvedValue(null);
    const response = await GET(callback("?neon_auth_session_verifier=v1"));
    expect(response.headers.get("location")).toBe("https://shop.example/signin?error=google");
  });

  test("an existing Customer is signed in and recorded with the method", async () => {
    mocks.session.mockResolvedValue(session);
    mocks.isDeleted.mockResolvedValue(false);
    mocks.findCustomer.mockResolvedValue({ fullName: "Jane Doe" });
    const response = await GET(callback("?next=%2Fcart"));
    expect(response.headers.get("location")).toBe("https://shop.example/cart");
    expect(mocks.audit).toHaveBeenCalledWith({ userId: "user-1", fullName: "Jane Doe" }, "customer.signed_in", "Signed in with Google.", { metadata: { method: "google" } });
  });

  test("a new Google login is recorded as a sign-up once and goes to Complete profile", async () => {
    mocks.session.mockResolvedValue(session);
    mocks.isDeleted.mockResolvedValue(false);
    mocks.findCustomer.mockResolvedValue(undefined);
    const response = await GET(callback(""));
    expect(response.headers.get("location")).toBe("https://shop.example/complete-profile");
    expect(mocks.audit).toHaveBeenCalledWith({ userId: "user-1" }, "customer.signed_up", "Signed up with Google.", { metadata: { method: "google" }, idempotency_key: "registration:user-1" });
  });

  test("a closed account is signed out again and told why", async () => {
    mocks.session.mockResolvedValue(session);
    mocks.isDeleted.mockResolvedValue(true);
    mocks.signOut.mockResolvedValue(undefined);
    const response = await GET(callback(""));
    expect(response.headers.get("location")).toBe("https://shop.example/signin?error=deleted");
    expect(mocks.signOut).toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  test("the proxy lets the return trip through before any session exists", () => {
    expect(decideRouteAccess({ pathname: "/auth/google/callback", search: "?neon_auth_session_verifier=v1", hasSession: false })).toEqual({ action: "next" });
  });
});
