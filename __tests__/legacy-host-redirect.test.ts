import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { legacyHostRedirect } from "@/lib/site/legacy-host";
import { proxy } from "@/proxy";

const NEW_URL = "https://brenraphaels.tech";
const OLD_HOST = "shop.buildwrite.me";

function request(path: string, host: string, method = "GET") {
  return new NextRequest(`https://${host}${path}`, { method, headers: { host } });
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", `${NEW_URL}/`);
  vi.stubEnv("STOREFRONT_LEGACY_HOSTS", ` ${OLD_HOST.toUpperCase()} , other.example.com`);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Legacy host redirect", () => {
  test("moves a page on the old host to the same path and query on the public origin", () => {
    const response = legacyHostRedirect(request("/products/ube-jam?size=large", OLD_HOST));

    expect(response?.status).toBe(308);
    expect(response?.headers.get("location")).toBe(`${NEW_URL}/products/ube-jam?size=large`);
  });

  test.each(["/careers", "/careers/jobs/1", "/verify-email?token=t", "/reset-password?token=t", "/"])(
    "moves %s, so old emailed links and bookmarks keep working",
    (path) => {
      expect(legacyHostRedirect(request(path, OLD_HOST))?.headers.get("location")).toBe(`${NEW_URL}${path}`);
    },
  );

  test("ignores a port on the Host header", () => {
    expect(legacyHostRedirect(request("/", `${OLD_HOST}:443`))?.status).toBe(308);
  });

  test("leaves the public host, the container's own address and unknown hosts alone", () => {
    expect(legacyHostRedirect(request("/", "brenraphaels.tech"))).toBeNull();
    expect(legacyHostRedirect(request("/api/health", "0.0.0.0:3000"))).toBeNull();
    expect(legacyHostRedirect(request("/", "ca-ecommerce.ashybeach.azurecontainerapps.io"))).toBeNull();
  });

  test.each([
    ["GET", "/api/health"],
    ["POST", "/api/webhooks/xendit"],
    ["POST", "/api/webhooks/xendit/refunds"],
    ["POST", "/api/webhooks/careers-neon-auth"],
    ["GET", "/api/auth/get-session"],
  ])("never moves API calls (%s %s), so webhooks and server callers keep working", (method, path) => {
    expect(legacyHostRedirect(request(path, OLD_HOST, method))).toBeNull();
  });

  test("moves only reads: a form post on the old host is left alone", () => {
    expect(legacyHostRedirect(request("/checkout", OLD_HOST, "POST"))).toBeNull();
    expect(legacyHostRedirect(request("/checkout", OLD_HOST, "HEAD"))?.status).toBe(308);
  });

  test("does nothing when no legacy host is configured", () => {
    vi.stubEnv("STOREFRONT_LEGACY_HOSTS", "");
    expect(legacyHostRedirect(request("/", OLD_HOST))).toBeNull();
  });

  test("never redirects to itself when the public origin is also listed as legacy", () => {
    vi.stubEnv("STOREFRONT_LEGACY_HOSTS", "brenraphaels.tech");
    expect(legacyHostRedirect(request("/", "brenraphaels.tech"))).toBeNull();
  });

  test("is applied by the proxy before the session check", async () => {
    const response = await proxy(request("/profile", OLD_HOST));

    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe(`${NEW_URL}/profile`);
  });

  test("leaves pages on the public host to the usual proxy", async () => {
    const response = await proxy(request("/", "brenraphaels.tech"));

    expect(response.status).not.toBe(308);
  });
});
