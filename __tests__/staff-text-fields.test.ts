import { describe, expect, test } from "vitest";

import { parseInternalOrderStatusUpdate } from "../lib/orders/internal-status";
import { changeRefundDestinationInput } from "../lib/returns/change-refund-destination";
import { refundDestinationInput } from "../lib/returns/refund-destination";
import { staffPersonNameField, staffReasonField, transferReferenceField } from "../lib/validators/staff";

const error = (result: { success: boolean; error?: { issues: { message: string }[] } }) => (result.success ? undefined : result.error!.issues[0].message);

describe("a reason Staff write", () => {
  const reason = staffReasonField("Reason");

  test("is cleaned and keeps its line breaks", () => {
    expect(reason.parse("  Customer   asked\r\nto cancel.  ")).toBe("Customer asked\nto cancel.");
  });

  test("turns away angle brackets, control and hidden characters", () => {
    for (const value of ["<script>", "late\u0007", "late\u200b payment", "late \u202e"]) {
      expect(error(reason.safeParse(value)), JSON.stringify(value)).toBe("Reason cannot contain angle brackets or control characters");
    }
  });

  test("is required when given, and has its limit", () => {
    expect(error(reason.safeParse("   "))).toBe("Reason is required");
    expect(error(reason.safeParse("a".repeat(501)))).toBe("Must be 500 characters or fewer");
    expect(reason.optional().parse(undefined)).toBeUndefined();
  });

  test("reaches the Order status update", () => {
    expect(() => parseInternalOrderStatusUpdate({ status: "cancelled", reason: "<b>no</b>" })).toThrow(/angle brackets/);
    expect(parseInternalOrderStatusUpdate({ status: "cancelled", reason: "  Out of   stock " })).toMatchObject({ cancelReason: "Out of stock" });
  });
});

describe("the name of who approved or recorded", () => {
  const name = staffPersonNameField("Approved by");
  test("is cleaned, and holds only what names hold", () => {
    expect(name.parse("  Ana   Reyes ")).toBe("Ana Reyes");
    expect(name.safeParse("Ana\u200b Reyes").success).toBe(false);
    expect(name.safeParse("Ana <Reyes>").success).toBe(false);
    expect(name.safeParse("").success).toBe(false);
  });
});

describe("a transfer reference", () => {
  const reference = transferReferenceField({ min: 4, max: 100 });
  test("is cleaned, one line, with the same message for every problem", () => {
    expect(reference.parse("  GC 1234\t5678 ")).toBe("GC 1234 5678");
    for (const value of ["abc", "a".repeat(101), "1234<5", "1234\u200b5", 42]) {
      expect(error(reference.safeParse(value)), String(value)).toBe("Enter the transfer reference, 4 to 100 characters.");
    }
  });
});

describe("a refund destination", () => {
  const base = { method: "gcash", accountNumber: "0917 123 4567", confirmed: true } as const;

  test("stores the name and bank cleaned", () => {
    expect(refundDestinationInput.parse({ ...base, accountName: "  María   Santos " }).accountName).toBe("María Santos");
    const bank = refundDestinationInput.parse({ method: "bank-transfer", accountName: "Maria Santos", accountNumber: "1234-5678", bankName: "  BDO   Unibank ", confirmed: true });
    expect(bank).toMatchObject({ accountNumber: "12345678", bankName: "BDO Unibank" });
  });

  test("turns away hidden characters with a clear reason", () => {
    expect(error(refundDestinationInput.safeParse({ ...base, accountName: "Maria\u200b Santos" }))).toBe("Enter the account name without hidden characters.");
    expect(error(refundDestinationInput.safeParse({ method: "bank-transfer", accountName: "Maria Santos", accountNumber: "12345678", bankName: "BDO\u202e", confirmed: true })))
      .toBe("Enter the bank name without hidden characters.");
  });

  test("a Manager's change checks the same fields and a cleaned reason", () => {
    const change = { method: "gcash", accountName: "Maria Santos", accountNumber: "09171234567", bankName: null, customerConfirmed: true, staffId: "s1", staffName: "Ana Reyes" };
    expect(changeRefundDestinationInput.parse({ ...change, reason: " Customer  called.\n " }).reason).toBe("Customer called.");
    expect(changeRefundDestinationInput.safeParse({ ...change, accountName: 7, reason: "ok" }).success).toBe(false);
    expect(error(changeRefundDestinationInput.safeParse({ ...change, reason: "<i>" }))).toBe("Reason for the change cannot contain angle brackets or control characters");
  });
});
