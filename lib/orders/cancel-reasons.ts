/**
 * Why the shop cancels an Order or a delivery (owner's request, 2026-12-13). CREOMS keeps the same list
 * (`features/orders/cancel-reasons.ts` there): Staff pick one and may add a note, which Other needs. The reason arrives and is
 * stored as one text, "Label" or "Label: note", so it reads back into its label and note here for the Customer.
 */
export const CANCEL_REASONS = [
  { code: "customer-asked", label: "Customer asked to cancel" },
  { code: "address", label: "Wrong or incomplete address" },
  { code: "courier", label: "Courier problem" },
  { code: "stock", label: "Item damaged or out of stock" },
  { code: "payment", label: "Payment problem" },
  { code: "other", label: "Other" },
] as const;

export type CancelReasonCode = (typeof CANCEL_REASONS)[number]["code"];

/** The shop's reason read back into its label and note; null for any other text (an older reason, or the Customer's own words). */
export function parseCancelReason(text: string | null | undefined): { code: CancelReasonCode; label: string; note: string } | null {
  const value = (text ?? "").trim();
  for (const reason of CANCEL_REASONS) {
    if (value === reason.label) return reason.code === "other" ? null : { code: reason.code, label: reason.label, note: "" };
    if (value.startsWith(`${reason.label}: `)) {
      const note = value.slice(reason.label.length + 2).trim();
      return note || reason.code !== "other" ? { code: reason.code, label: reason.label, note } : null;
    }
  }
  return null;
}
