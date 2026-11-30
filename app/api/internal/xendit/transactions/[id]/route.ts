import { creomsXenditCredential, verifyCreomsCredential } from "@/lib/orders/creoms-credential";
import { createXenditClient, isTestMode, XenditError, xenditConfig } from "@/lib/payments/xendit";

export const runtime = "nodejs";

/** Xendit transaction ids are `txn_` and a UUID; anything else never reaches Xendit. */
const ID = /^[A-Za-z0-9_-]{1,100}$/;

/**
 * One Xendit transaction in full, for CREOMS's transaction page: fee, net amount, settlement, the Payments API ids
 * and, when there is a payment request, the provider's receipt number. Read-only; read when Staff open the page.
 * The payment request is a best-effort extra: when Xendit cannot give it, the transaction is still answered.
 */
export async function GET(request: Request, context: RouteContext<"/api/internal/xendit/transactions/[id]">) {
  const headers = { "Cache-Control": "no-store" };
  if (!verifyCreomsCredential(request.headers, new Date(), creomsXenditCredential)) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  }
  const { id } = await context.params;
  if (!ID.test(id)) return Response.json({ error: "Invalid transaction id." }, { status: 400, headers });

  const config = xenditConfig();
  if (!config) return Response.json({ error: "Online payment is not set up on the storefront." }, { status: 503, headers });
  const xendit = createXenditClient(config);
  try {
    const transaction = await xendit.getTransaction(id);
    const payment = transaction.paymentRequestId
      ? await xendit.getPaymentRequest(transaction.paymentRequestId).catch((error) => {
        console.error("The Xendit payment request could not be read for CREOMS", error);
        return null;
      })
      : null;
    return Response.json({ transaction, payment, testMode: isTestMode(config) }, { headers });
  } catch (error) {
    if (error instanceof XenditError && error.status === 404) return Response.json({ error: "Xendit has no such transaction." }, { status: 404, headers });
    console.error("The Xendit transaction could not be read for CREOMS", error);
    return Response.json({ error: "Xendit could not be reached." }, { status: 502, headers });
  }
}
