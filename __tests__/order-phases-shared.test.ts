import { describe, expect, test } from "vitest";

import { customerCancelMode } from "@/lib/orders/customer-cancellable";
import { orderPhaseOf } from "@/lib/orders/order-view";
import type { Order } from "@/lib/orders/orders";

import table from "./fixtures/order-phases.json";

type Case = { status: Order["status"]; paymentMethod: Order["paymentMethod"]; failedOpen: boolean; completedAgoHours?: number | null; extended?: boolean; returnState?: "open" | "closed"; phase: string };
const cases = table.cases as Case[];

describe("the Order phase both apps share (CREOMS holds the same table)", () => {
  test.each(cases)("$status · $paymentMethod · failed $failedOpen · ago $completedAgoHours h · extended $extended · return $returnState → $phase", ({ status, paymentMethod, failedOpen, completedAgoHours, extended, returnState, phase }) => {
    const now = Date.now();
    const at = typeof completedAgoHours === "number" ? new Date(now - completedAgoHours * 3600e3) : null;
    const dates = { deliveredAt: status === "delivered" ? at : null, collectedAt: status === "collected" ? at : null, refundWindowExtendedAt: extended ? new Date(now) : null };
    expect(orderPhaseOf({ status, paymentMethod, ...dates, returnState }, failedOpen, now)).toBe(phase);
  });
});

describe("what a Customer's Cancel does in each phase", () => {
  test.each(cases.filter((c) => !c.failedOpen))("$status · $paymentMethod ($phase)", ({ status, paymentMethod, phase }) => {
    // The request window closes when packing starts (owner's decision, 2026-12-07): `preparing` gets "Contact us".
    const expected = phase === "to-pay" ? "instant" : phase === "to-ship" ? (status === "preparing" ? "contact" : "request") : null;
    expect(customerCancelMode({ status, paymentMethod })).toBe(expected);
  });

  test("a paid Order whose packing has started is past the request window", () => {
    expect(customerCancelMode({ status: "paid", paymentMethod: "gcash", packingStartedAt: new Date() })).toBe("contact");
    expect(customerCancelMode({ status: "paid", paymentMethod: "gcash", packingStartedAt: null })).toBe("request");
  });
});
