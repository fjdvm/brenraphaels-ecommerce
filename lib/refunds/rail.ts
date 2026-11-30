/**
 * How a refund's money goes back. A payment made with an e-wallet is refunded against its Xendit invoice; anything
 * else (a bank payment, or Cash on Delivery) is paid out to the account the Customer gives. The invoice's actual
 * channel decides, not the Order's payment method: a "bank-transfer" invoice has no channel restriction, so the
 * Customer may have paid it with GCash.
 */

/** E-wallet channels Xendit can refund against the invoice. */
export const EWALLET_CHANNELS = new Set(["GCASH", "PAYMAYA", "GRABPAY", "SHOPEEPAY"]);

export type RailChoice = { rail: "xendit-refund"; invoiceId: string } | { rail: "xendit-payout" };

export function chooseRail(input: { paidInvoice: { id: string; paymentChannel: string | null } | null }): RailChoice {
  const channel = input.paidInvoice?.paymentChannel?.toUpperCase();
  if (input.paidInvoice && channel && EWALLET_CHANNELS.has(channel)) return { rail: "xendit-refund", invoiceId: input.paidInvoice.id };
  return { rail: "xendit-payout" };
}

/**
 * Banks Xendit's Philippine payout coverage page names by code (docs.xendit.co/docs/payouts-coverage-philippines).
 * Keys are lower case with spaces removed. A bank not listed here is refunded manually rather than guessed at.
 */
export const BANK_CHANNELS: Record<string, string> = {
  bdo: "PH_BDO", bdounibank: "PH_BDO", bancodeoro: "PH_BDO",
  bpi: "PH_BPI", bankofthephilippineislands: "PH_BPI",
  securitybank: "PH_SEC", sec: "PH_SEC",
  unionbank: "PH_UBP", unionbankofthephilippines: "PH_UBP", ubp: "PH_UBP",
};

export function payoutChannelFor(destination: { method: "gcash" | "maya" | "bank-transfer"; bankName: string | null }): string | null {
  if (destination.method === "gcash") return "PH_GCASH";
  if (destination.method === "maya") return "PH_PAYMAYA";
  const key = destination.bankName?.toLowerCase().replace(/[\s.,-]/g, "");
  return key ? BANK_CHANNELS[key] ?? null : null;
}
