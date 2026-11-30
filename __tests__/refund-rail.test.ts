import { expect, test } from "vitest";

import { chooseRail, payoutChannelFor } from "../lib/refunds/rail";

test("an e-wallet payment is refunded against its invoice; anything else is paid out", () => {
  expect(chooseRail({ paidInvoice: { id: "inv", paymentChannel: "GCASH" } })).toEqual({ rail: "xendit-refund", invoiceId: "inv" });
  expect(chooseRail({ paidInvoice: { id: "inv", paymentChannel: "PAYMAYA" } })).toEqual({ rail: "xendit-refund", invoiceId: "inv" });
  // A "bank-transfer" invoice has no channel restriction, so it may have been paid with an e-wallet: the channel decides.
  expect(chooseRail({ paidInvoice: { id: "inv", paymentChannel: "BPI" } })).toEqual({ rail: "xendit-payout" });
  expect(chooseRail({ paidInvoice: { id: "inv", paymentChannel: null } })).toEqual({ rail: "xendit-payout" });
  expect(chooseRail({ paidInvoice: null })).toEqual({ rail: "xendit-payout" });
});

test("maps a refund destination to Xendit's payout channel", () => {
  expect(payoutChannelFor({ method: "gcash", bankName: null })).toBe("PH_GCASH");
  expect(payoutChannelFor({ method: "maya", bankName: null })).toBe("PH_PAYMAYA");
  expect(payoutChannelFor({ method: "bank-transfer", bankName: " bdo " })).toBe("PH_BDO");
  expect(payoutChannelFor({ method: "bank-transfer", bankName: "BDO Unibank" })).toBe("PH_BDO");
  expect(payoutChannelFor({ method: "bank-transfer", bankName: "Bank of Nowhere" })).toBeNull();
  expect(payoutChannelFor({ method: "bank-transfer", bankName: null })).toBeNull();
});
