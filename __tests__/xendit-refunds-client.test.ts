import { expect, test, vi } from "vitest";

import { createXenditClient, XenditError } from "../lib/payments/xendit";

const config = { secretKey: "xnd_development_key", webhookToken: "token", baseUrl: "https://api.xendit.test" };
function client(respond: (url: URL, init: RequestInit) => Response) {
  const fetcher = vi.fn(async (input: string, init: RequestInit) => respond(new URL(input), init));
  return { xendit: createXenditClient(config, fetcher as unknown as typeof fetch), fetcher };
}
const sent = (fetcher: ReturnType<typeof vi.fn>, i = 0) => {
  const [url, init] = fetcher.mock.calls[i] as [string, RequestInit];
  return { url: new URL(url), init, body: JSON.parse(String(init.body ?? "null")), headers: init.headers as Record<string, string> };
};

test("createRefund refunds the paid invoice in pesos, keyed by the refund id", async () => {
  const { xendit, fetcher } = client(() => Response.json({ id: "rfd_1", reference_id: "ref_1", status: "PENDING", amount: 355, failure_code: null }));
  const refund = await xendit.createRefund({ refundId: "ref_1", invoiceId: "inv_1", amountInCentavos: 35500, reason: "CANCELLATION" });
  expect(refund).toEqual({ id: "rfd_1", referenceId: "ref_1", status: "PENDING", amountInCentavos: 35500, failureCode: null });
  const call = sent(fetcher);
  expect(call.url.pathname).toBe("/refunds");
  expect(call.init.method).toBe("POST");
  expect(call.headers["Idempotency-key"]).toBe("ref_1");
  expect(call.body).toEqual({ invoice_id: "inv_1", reference_id: "ref_1", amount: 355, currency: "PHP", reason: "CANCELLATION" });
});

test("createPayout sends to the account through its channel", async () => {
  const { xendit, fetcher } = client(() => Response.json({ id: "disb-1", reference_id: "ref_2", status: "ACCEPTED", amount: 120.5 }));
  const payout = await xendit.createPayout({ refundId: "ref_2", channelCode: "PH_BDO", accountName: "Maria Santos", accountNumber: "001234567890", amountInCentavos: 12050, description: "Refund for Order #7" });
  expect(payout).toEqual({ id: "disb-1", referenceId: "ref_2", status: "ACCEPTED", amountInCentavos: 12050, failureCode: null });
  const call = sent(fetcher);
  expect(call.url.pathname).toBe("/v2/payouts");
  expect(call.headers["Idempotency-key"]).toBe("ref_2");
  expect(call.body).toEqual({ reference_id: "ref_2", channel_code: "PH_BDO", channel_properties: { account_holder_name: "Maria Santos", account_number: "001234567890" }, amount: 120.5, currency: "PHP", description: "Refund for Order #7" });
});

test("getRefund and getPayout read the object back", async () => {
  const { xendit, fetcher } = client((url) => url.pathname.startsWith("/refunds")
    ? Response.json({ id: "rfd_1", reference_id: "ref_1", status: "SUCCEEDED", amount: 355 })
    : Response.json({ id: "disb-1", reference_id: "ref_2", status: "FAILED", amount: 10, failure_code: "INVALID_DESTINATION" }));
  expect(await xendit.getRefund("rfd_1")).toMatchObject({ status: "SUCCEEDED", amountInCentavos: 35500 });
  expect(await xendit.getPayout("disb-1")).toMatchObject({ status: "FAILED", failureCode: "INVALID_DESTINATION" });
  expect(sent(fetcher, 0).url.pathname).toBe("/refunds/rfd_1");
  expect(sent(fetcher, 1).url.pathname).toBe("/v2/payouts/disb-1");
});

test("a refusal throws Xendit's message", async () => {
  const { xendit } = client(() => Response.json({ error_code: "INSUFFICIENT_BALANCE", message: "INSUFFICIENT_BALANCE" }, { status: 400 }));
  const attempt = xendit.createRefund({ refundId: "r", invoiceId: "i", amountInCentavos: 100, reason: "CANCELLATION" });
  await expect(attempt).rejects.toBeInstanceOf(XenditError);
  await expect(attempt).rejects.toThrow("INSUFFICIENT_BALANCE");
});
