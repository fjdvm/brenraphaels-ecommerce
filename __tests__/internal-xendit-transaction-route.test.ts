import { afterEach, expect, test, vi } from "vitest";
import { creomsXenditCredential, mintCreomsCredential } from "../lib/orders/creoms-credential";

const secret = "x".repeat(40);
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const transaction = {
  id: "txn_2627632f", product_id: "ewc_907f13e2", type: "PAYMENT", status: "SUCCESS", amount: 355, currency: "PHP", cashflow: "MONEY_IN",
  channel_code: "GCASH", channel_category: "EWALLET", reference_id: "order-5074", account_identifier: null,
  net_amount: 344.35, settlement_status: "PENDING", estimated_settlement_time: "2026-12-02T08:17:00Z",
  created: "2026-11-30T08:17:55Z", updated: "2026-11-30T08:18:01Z",
  fee: { xendit_fee: 9.5, value_added_tax: 1.15, xendit_withholding_tax: 0, third_party_withholding_tax: 0, status: "COMPLETED" },
  product_data: { capture_id: "cptr-06a881ef", payment_request_id: "pr-386d6ab5", payment_link_id: "6b0d312de192c6b334e1afe3" },
};

function stubXendit(handler: (url: URL, init?: RequestInit) => Response) {
  vi.stubEnv("CREOMS_SERVICE_SECRET", secret);
  vi.stubEnv("XENDIT_SECRET_KEY", "xnd_development_key");
  vi.stubEnv("XENDIT_WEBHOOK_TOKEN", "token");
  const fetcher = vi.fn(async (input: string, init?: RequestInit) => handler(new URL(input), init));
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}
const call = async (id = "txn_2627632f", token = mintCreomsCredential({ secret, ...creomsXenditCredential })) => {
  const { GET } = await import("../app/api/internal/xendit/transactions/[id]/route");
  return GET(new Request(`https://shop.test/api/internal/xendit/transactions/${id}`, { headers: { Authorization: `Bearer ${token}` } }),
    { params: Promise.resolve({ id }) });
};

test("answers one transaction in full, with the provider's receipt and only the last four digits of the payer's account", async () => {
  const fetcher = stubXendit((url) => url.pathname.startsWith("/v3/payment_requests/")
    ? Response.json({ status: "SUCCEEDED", description: "Bren Raphael's Order #5074", latest_payment: {
      payment_id: "py-1", status: "SUCCEEDED", payment_details: { receipt_id: "4ce991fc", issuer_name: "GCASH", payer_account_number: "0917 123 4567", payer_name: "Juan Dela Cruz" } } })
    : Response.json(transaction));
  const response = await call();
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  const body = await response.json();
  expect(body.testMode).toBe(true);
  expect(body.transaction).toMatchObject({
    id: "txn_2627632f", productId: "ewc_907f13e2", amountInCentavos: 35500, netAmountInCentavos: 34435, settlementStatus: "PENDING",
    estimatedSettlementAt: "2026-12-02T08:17:00.000Z", referenceId: "order-5074",
    fee: { xenditFeeInCentavos: 950, vatInCentavos: 115, withholdingTaxInCentavos: 0, thirdPartyWithholdingTaxInCentavos: 0, status: "COMPLETED" },
    paymentRequestId: "pr-386d6ab5", captureId: "cptr-06a881ef", paymentLinkId: "6b0d312de192c6b334e1afe3",
  });
  expect(body.payment).toEqual({ paymentId: "py-1", status: "SUCCEEDED", description: "Bren Raphael's Order #5074", receiptId: "4ce991fc", issuerName: "GCASH", payerAccountLast4: "4567" });
  expect(JSON.stringify(body)).not.toContain("Juan");
  const prCall = fetcher.mock.calls.find(([u]) => String(u).includes("/v3/payment_requests/pr-386d6ab5"))!;
  expect((prCall[1]?.headers as Record<string, string>)["api-version"]).toBe("2024-11-11");
});

test("still answers the transaction when the payment request cannot be read, or there is none", async () => {
  stubXendit((url) => url.pathname.startsWith("/v3/") ? new Response("{}", { status: 500 }) : Response.json(transaction));
  expect((await (await call()).json()).payment).toBeNull();
  const fetcher = stubXendit(() => Response.json({ ...transaction, product_data: undefined, fee: undefined }));
  const body = await (await call()).json();
  expect(body.payment).toBeNull();
  expect(body.transaction).toMatchObject({ fee: null, paymentRequestId: null });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test("refuses a bad credential or id, and tells a missing transaction from Xendit being down", async () => {
  stubXendit((url) => url.pathname.endsWith("txn_missing") ? Response.json({ error_code: "DATA_NOT_FOUND" }, { status: 404 }) : new Response("down", { status: 503 }));
  expect((await call("txn_2627632f", "nope")).status).toBe(401);
  expect((await call("txn_2627632f", mintCreomsCredential({ secret }))).status).toBe(401);
  expect((await call("..%2Fbalance")).status).toBe(400);
  expect((await call("txn_missing")).status).toBe(404);
  expect((await call()).status).toBe(502);
  vi.stubEnv("XENDIT_SECRET_KEY", "");
  expect((await call()).status).toBe(503);
});
