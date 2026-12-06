import { describe, expect, test } from "vitest";

import { customerCancelMode } from "@/lib/orders/customer-cancellable";
import { orderPhaseOf } from "@/lib/orders/order-view";
import type { Order } from "@/lib/orders/orders";

import table from "./fixtures/order-phases.json";

type Case = { status: Order["status"]; paymentMethod: Order["paymentMethod"]; failedOpen: boolean; phase: string };
const cases = table.cases as Case[];

describe("the Order phase both apps share (CREOMS holds the same table)", () => {
  test.each(cases)("$status · $paymentMethod · failed $failedOpen → $phase", ({ status, paymentMethod, failedOpen, phase }) => {
    expect(orderPhaseOf({ status, paymentMethod }, failedOpen)).toBe(phase);
  });
});

describe("what a Customer's Cancel does in each phase", () => {
  test.each(cases.filter((c) => !c.failedOpen))("$status · $paymentMethod ($phase)", ({ status, paymentMethod, phase }) => {
    const expected = phase === "to-pay" ? "instant" : phase === "to-ship" ? "request" : null;
    expect(customerCancelMode({ status, paymentMethod })).toBe(expected);
  });
});
