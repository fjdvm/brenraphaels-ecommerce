import { afterEach, expect, test, vi } from "vitest";
import { creomsXenditCredential, mintCreomsCredential } from "../lib/orders/creoms-credential";
import { MAX_TRANSACTIONS, TRANSACTION_TYPES } from "../lib/payments/xendit";

const secret = "x".repeat(40);
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const raw = (id: string, extra: Record<string, unknown> = {}) => ({
  id, type: "PAYMENT", status: "SUCCESSFUL", amount: 355, currency: "PHP", cashflow: "MONEY_IN",
  channel_code: "PH_GCASH", channel_category: "EWALLET", reference_id: "order-5074", created: "2026-11-30T08:17:55Z", ...extra,
});

function stubXendit(handler: (url: URL) => Response) {
  vi.stubEnv("CREOMS_SERVICE_SECRET", secret);
  vi.stubEnv("XENDIT_SECRET_KEY", "xnd_development_key");
  vi.stubEnv("XENDIT_WEBHOOK_TOKEN", "token");
  const fetcher = vi.fn(async (input: string) => handler(new URL(input)));
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}
const call = async (query = "", token = mintCreomsCredential({ secret, ...creomsXenditCredential })) => {
  const { GET } = await import("../app/api/internal/xendit/transactions/route");
  return GET(new Request(`https://shop.test/api/internal/xendit/transactions${query}`, { headers: { Authorization: `Bearer ${token}` } }));
};

test("CREOMS reads the Xendit ledger and balance through the storefront, which holds the key", async () => {
  const fetcher = stubXendit((url) => url.pathname === "/balance"
    ? Response.json({ balance: 1000000 })
    : Response.json({ has_more: false, data: [raw("txn_1"), raw("txn_2", { type: "TOPUP", amount: 1000000, channel_code: null, reference_id: "topupactivity-1" })] }));
  const response = await call("?from=2026-11-01T00:00:00.000Z&to=2026-12-01T00:00:00.000Z");
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  const body = await response.json();
  expect(body).toMatchObject({ balanceInCentavos: 100000000, testMode: true, truncated: false });
  expect(body.transactions).toEqual([
    { id: "txn_1", type: "PAYMENT", status: "SUCCESSFUL", amountInCentavos: 35500, currency: "PHP", cashflow: "MONEY_IN", channelCode: "PH_GCASH", channelCategory: "EWALLET", referenceId: "order-5074", createdAt: "2026-11-30T08:17:55.000Z" },
    { id: "txn_2", type: "TOPUP", status: "SUCCESSFUL", amountInCentavos: 100000000, currency: "PHP", cashflow: "MONEY_IN", channelCode: null, channelCategory: "EWALLET", referenceId: "topupactivity-1", createdAt: "2026-11-30T08:17:55.000Z" },
  ]);
  const ledgerUrl = new URL(fetcher.mock.calls.find(([u]) => String(u).includes("/transactions"))![0] as string);
  expect(ledgerUrl.searchParams.get("created[gte]")).toBe("2026-11-01T00:00:00.000Z");
  // Only parameters Xendit documents: created[lte] (no created[lt]) and no sort parameters.
  expect(ledgerUrl.searchParams.get("created[lte]")).toBe("2026-11-30T23:59:59.999Z");
  expect([...ledgerUrl.searchParams.keys()].sort()).toEqual(["created[gte]", "created[lte]", "limit"]);
});

test("follows Xendit's pages and stops at the cap", async () => {
  let page = 0;
  stubXendit((url) => url.pathname === "/balance" ? Response.json({ balance: 0 })
    : Response.json({ has_more: true, data: Array.from({ length: 50 }, (_, i) => raw(`txn_${page++}_${i}`)) }));
  const body = await (await call()).json();
  expect(body.transactions).toHaveLength(MAX_TRANSACTIONS);
  expect(body.truncated).toBe(true);
});

test("refuses a missing or wrong-scope credential and bad dates, and says so when Xendit cannot answer", async () => {
  stubXendit(() => new Response("down", { status: 503 }));
  expect((await call("", "nope")).status).toBe(401);
  expect((await call("", mintCreomsCredential({ secret }))).status).toBe(401);
  expect((await call("?from=yesterday")).status).toBe(400);
  expect((await call()).status).toBe(502);
  vi.stubEnv("XENDIT_SECRET_KEY", "");
  expect((await call()).status).toBe(503);
});

test("passes Xendit's status and error code back with the 502, so CREOMS can tell a rate limit from an outage", async () => {
  stubXendit((url) => url.pathname === "/balance" ? Response.json({ balance: 0 })
    : Response.json({ error_code: "RATE_LIMIT_EXCEEDED", message: "Too many requests" }, { status: 429 }));
  const limited = await call();
  expect(limited.status).toBe(502);
  expect(await limited.json()).toEqual({ error: "Xendit could not be reached.", xenditStatus: 429, xenditCode: "RATE_LIMIT_EXCEEDED", balanceInCentavos: 0, testMode: true });

  stubXendit(() => Response.json({ message: "Something unexpected happened" }, { status: 500 }));
  expect(await (await call()).json()).toEqual({ error: "Xendit could not be reached.", xenditStatus: 500 });

  stubXendit(() => { throw new TypeError("fetch failed"); });
  expect(await (await call()).json()).toEqual({ error: "Xendit could not be reached." });
});

test("sends Xendit's balance with the 502 when only the transaction list fails", async () => {
  stubXendit((url) => url.pathname === "/balance" ? Response.json({ balance: 1003116.06 })
    : Response.json({ error_code: "SERVER_ERROR", message: "Something unexpected happened" }, { status: 500 }));
  const response = await call();
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({
    error: "Xendit could not be reached.", xenditStatus: 500, xenditCode: "SERVER_ERROR", balanceInCentavos: 100311606, testMode: true,
  });

  // The balance failing alone sends no balance.
  stubXendit((url) => url.pathname === "/balance" ? Response.json({ message: "down" }, { status: 503 }) : Response.json({ has_more: false, data: [] }));
  expect(await (await call()).json()).toEqual({ error: "Xendit could not be reached.", xenditStatus: 503 });
});

test("when Xendit's whole list fails on its side, lists each type on its own and leaves out only the type that fails", async () => {
  // Xendit's test account since 2026-12-08: any list holding one of two PAYMENT records answers 500.
  const fetcher = stubXendit((url) => {
    if (url.pathname === "/balance") return Response.json({ balance: 1003116.06 });
    const type = url.searchParams.get("types");
    if (!type || type === "PAYMENT") return Response.json({ error_code: "SERVER_ERROR", message: "Something unexpected happened" }, { status: 500 });
    if (type === "TOPUP") return Response.json({ has_more: false, data: [raw("txn_top", { type: "TOPUP", reference_id: "topupactivity-1", created: "2026-11-02T00:00:00Z" })] });
    if (type === "REFUND") return Response.json({ has_more: false, data: [raw("txn_ref", { type: "REFUND", created: "2026-11-03T00:00:00Z" })] });
    return Response.json({ has_more: false, data: [] });
  });
  const response = await call("?from=2026-11-01T00:00:00.000Z&to=2026-12-01T00:00:00.000Z");
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).toMatchObject({ balanceInCentavos: 100311606, truncated: false, paymentsUnlisted: true, unlistedTypes: ["PAYMENT"] });
  // Newest first, across types.
  expect(body.transactions.map((t: { id: string }) => t.id)).toEqual(["txn_ref", "txn_top"]);

  const listUrls = fetcher.mock.calls.map(([u]) => new URL(u as string)).filter((u) => u.pathname === "/transactions");
  // One call for the whole list, then one per type; each carries one type and the same period.
  expect(listUrls).toHaveLength(1 + TRANSACTION_TYPES.length);
  expect(listUrls.slice(1).map((u) => u.searchParams.getAll("types"))).toEqual(TRANSACTION_TYPES.map((t) => [t]));
  expect(listUrls.every((u) => u.searchParams.get("created[gte]") === "2026-11-01T00:00:00.000Z")).toBe(true);
});

test("a healthy list reads once and says nothing is unlisted", async () => {
  const fetcher = stubXendit((url) => url.pathname === "/balance" ? Response.json({ balance: 0 }) : Response.json({ has_more: false, data: [raw("txn_1")] }));
  const body = await (await call()).json();
  expect(body).toMatchObject({ paymentsUnlisted: false, unlistedTypes: [] });
  expect(fetcher.mock.calls.filter(([u]) => new URL(u as string).pathname === "/transactions")).toHaveLength(1);
});

test("a rate limit or refused key while listing by type still fails the whole read", async () => {
  for (const [status, code] of [[429, "RATE_LIMIT_EXCEEDED"], [401, "INVALID_API_KEY"]] as const) {
    stubXendit((url) => {
      if (url.pathname === "/balance") return Response.json({ balance: 0 });
      if (url.searchParams.get("types") === "REFUND") return Response.json({ error_code: code }, { status });
      if (!url.searchParams.get("types") || url.searchParams.get("types") === "PAYMENT") return Response.json({ error_code: "SERVER_ERROR" }, { status: 500 });
      return Response.json({ has_more: false, data: [] });
    });
    const response = await call();
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ xenditStatus: status, xenditCode: code });
  }
});
