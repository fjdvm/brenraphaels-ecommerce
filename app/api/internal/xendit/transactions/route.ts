import { creomsXenditCredential, verifyCreomsCredential } from "@/lib/orders/creoms-credential";
import { createXenditClient, isTestMode, XenditError, xenditConfig } from "@/lib/payments/xendit";

export const runtime = "nodejs";

const parseDate = (value: string | null) => {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/**
 * The shop's Xendit ledger and cash balance, for CREOMS's Transactions page. CREOMS holds no Xendit key, so it
 * asks here. Read-only; read when Staff open the page or change the period, never cached and never polled.
 * `?from=` and `?to=` (ISO dates) limit the transactions; the balance is always the live one.
 * When Xendit answers with an error, its HTTP status and `error_code` go back with the 502, so CREOMS can tell a rate
 * limit (429) from a refused key (401/403) or a fault on Xendit's side (5xx). Neither carries anything secret.
 */
export async function GET(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  if (!verifyCreomsCredential(request.headers, new Date(), creomsXenditCredential)) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  }
  const url = new URL(request.url);
  const from = parseDate(url.searchParams.get("from"));
  const to = parseDate(url.searchParams.get("to"));
  if (from === null || to === null) return Response.json({ error: "from and to must be ISO dates." }, { status: 400, headers });

  const config = xenditConfig();
  if (!config) return Response.json({ error: "Online payment is not set up on the storefront." }, { status: 503, headers });
  const xendit = createXenditClient(config);
  try {
    const [{ transactions, truncated }, balanceInCentavos] = await Promise.all([xendit.listTransactions({ from, to }), xendit.getBalance()]);
    return Response.json({ transactions, truncated, balanceInCentavos, testMode: isTestMode(config) }, { headers });
  } catch (error) {
    console.error("The Xendit ledger could not be read for CREOMS", error);
    const cause = error instanceof XenditError && error.status ? { xenditStatus: error.status, ...(error.code ? { xenditCode: error.code } : {}) } : {};
    return Response.json({ error: "Xendit could not be reached.", ...cause }, { status: 502, headers });
  }
}
