import { describe, expect, test } from "vitest";

import { ONGOING_PHASES, ORDER_TABS, formatPlacedAt, isToRate, orderBadges, orderPhaseOf, orderTrackerSteps, type OrderView } from "../lib/orders/order-view";

const base: OrderView = {
  fulfillmentMethod: "pickup",
  paymentMethod: "cash-on-delivery",
  status: "placed",
  deliveryFeeInCentavos: null,
  paymentProof: null,
};
const order = (overrides: Partial<OrderView>): OrderView => ({ ...base, ...overrides });

describe("orderTrackerSteps", () => {
  test("names the pickup steps and marks the current one", () => {
    const steps = orderTrackerSteps(order({ status: "confirmed" }));
    expect(steps?.map((step) => step.label)).toEqual(["To pay", "To ship", "Ready for pickup", "Completed"]);
    expect(steps?.map((step) => step.state)).toEqual(["done", "current", "upcoming", "upcoming"]);
  });

  test("names the delivery steps", () => {
    const steps = orderTrackerSteps(order({ fulfillmentMethod: "delivery", status: "dispatched" }));
    expect(steps?.map((step) => step.label)).toEqual(["To pay", "To ship", "To receive", "Completed"]);
    expect(steps?.[2].state).toBe("current");
  });

  test("Cash on Delivery starts in To pay until the shop confirms it", () => {
    expect(orderTrackerSteps(order({ status: "placed" }))?.[0].state).toBe("current");
  });

  test("a prepaid Order stays on To pay until it is paid", () => {
    for (const status of ["placed", "confirmed", "awaiting payment"] as const) {
      expect(orderTrackerSteps(order({ status, paymentMethod: "gcash" }))?.[0].state).toBe("current");
    }
    expect(orderTrackerSteps(order({ status: "paid", paymentMethod: "gcash" }))?.[1].state).toBe("current");
  });

  test("a failed delivery passes To receive and ends on Failed instead of Completed", () => {
    expect(orderTrackerSteps(order({ fulfillmentMethod: "delivery", status: "dispatched" }), true)).toEqual([
      { label: "To pay", state: "done" },
      { label: "To ship", state: "done" },
      { label: "To receive", state: "done" },
      { label: "Failed", state: "failed" },
    ]);
  });

  test("a failed delivery is not Ongoing", () => {
    expect(ONGOING_PHASES).not.toContain("failed");
  });

  test("completes every step once delivered", () => {
    expect(orderTrackerSteps(order({ status: "delivered" }))?.every((step) => step.state === "done")).toBe(true);
  });

  test("a delivered Order inside its Return window shows every step done, its last step Delivered", () => {
    const steps = orderTrackerSteps(order({ fulfillmentMethod: "delivery", status: "delivered", deliveredAt: new Date() }));
    expect(steps?.every((step) => step.state === "done")).toBe(true);
    expect(steps?.map((step) => step.label)).toEqual(["To pay", "To ship", "To receive", "Delivered"]);
  });

  test("a collected Order inside its Return window reads Delivered too", () => {
    expect(orderTrackerSteps(order({ status: "collected", collectedAt: new Date() }))?.[3].label).toBe("Delivered");
  });

  test("the last step reads Completed once the Customer marks it received or the Return window closes", () => {
    const dayAndAHalfAgo = new Date(Date.now() - 36 * 3600e3);
    expect(orderTrackerSteps(order({ status: "received", deliveredAt: new Date() }))?.[3].label).toBe("Completed");
    expect(orderTrackerSteps(order({ status: "delivered", deliveredAt: dayAndAHalfAgo }))?.[3].label).toBe("Completed");
    expect(orderTrackerSteps(order({ status: "delivered", deliveredAt: dayAndAHalfAgo, refundWindowExtendedAt: new Date() }))?.[3].label).toBe("Delivered");
  });

  test("has no tracker for a cancelled Order", () => {
    expect(orderTrackerSteps(order({ status: "cancelled" }))).toBeNull();
  });
});

describe("orderPhaseOf", () => {
  test.each([
    [{ status: "placed" }, "to-pay"],
    [{ status: "placed", paymentMethod: "gcash" }, "to-pay"],
    [{ status: "confirmed", paymentMethod: "gcash" }, "to-pay"],
    [{ status: "awaiting payment", paymentMethod: "gcash" }, "to-pay"],
    [{ status: "confirmed" }, "to-ship"],
    [{ status: "paid", paymentMethod: "gcash" }, "to-ship"],
    [{ status: "preparing" }, "to-ship"],
    [{ status: "dispatched" }, "to-receive"],
    [{ status: "ready for pickup" }, "to-receive"],
    [{ status: "delivered" }, "completed"],
    [{ status: "collected" }, "completed"],
    [{ status: "received" }, "completed"],
    [{ status: "cancelled" }, "cancelled"],
  ] as const)("files %j under %s", (overrides, phase) => {
    expect(orderPhaseOf(order(overrides))).toBe(phase);
  });

  test("a dispatched Order with an open failed delivery is Failed", () => {
    expect(orderPhaseOf(order({ status: "dispatched" }), true)).toBe("failed");
  });
});

describe("Delivered phase", () => {
  test("lists Delivered after To receive and counts it as Ongoing", () => {
    const ids = ORDER_TABS.map((tab) => tab.id);
    expect(ids.indexOf("delivered")).toBe(ids.indexOf("to-receive") + 1);
    expect(ONGOING_PHASES).toContain("delivered");
  });

  test("badges a delivered Order as Delivered", () => {
    expect(orderBadges(order({ status: "delivered", deliveredAt: new Date() }))).toEqual([{ text: "Delivered", tone: "lavender" }]);
  });
});

describe("isToRate", () => {
  test("only a completed Order without a rating is To rate", () => {
    expect(isToRate(order({ status: "delivered" }), false)).toBe(true);
    expect(isToRate(order({ status: "received" }), true)).toBe(false);
    expect(isToRate(order({ status: "dispatched" }), false)).toBe(false);
  });
});

describe("orderBadges", () => {
  test("shows the status plus what the Customer still has to do", () => {
    expect(orderBadges(order({ status: "confirmed", paymentMethod: "gcash" }))).toEqual([
      { text: "To pay", tone: "lavender" },
      { text: "Payment needed", tone: "warning" },
    ]);
  });

  test("flags a Delivery Order whose fee is still being quoted", () => {
    expect(orderBadges(order({ fulfillmentMethod: "delivery" }))).toEqual([
      { text: "To pay", tone: "lavender" },
      { text: "Pay on delivery", tone: "neutral" },
      { text: "Delivery fee pending", tone: "warning" },
    ]);
  });

  test("a Cash on Delivery pickup Order waiting for confirmation says to pay at pickup", () => {
    expect(orderBadges(order({}))).toEqual([{ text: "To pay", tone: "lavender" }, { text: "Pay at pickup", tone: "neutral" }]);
  });

  test("a failed delivery shows Failed", () => {
    expect(orderBadges(order({ fulfillmentMethod: "delivery", status: "dispatched", deliveryFeeInCentavos: 100 }), true)).toEqual([{ text: "Failed", tone: "warning" }]);
  });

  test("an Order waiting for payment never shows a proof badge: manual proofs are retired", () => {
    const badges = orderBadges(order({ status: "awaiting payment", paymentMethod: "gcash", paymentProof: { gcashReferenceNumber: "1", screenshotPathname: null, screenshotFileId: null, submittedAt: new Date() } }));
    expect(badges.map((b) => b.text)).not.toContain("Pending Verification");
    expect(badges.map((b) => b.text).join(" ")).not.toMatch(/proof|Manager review/i);
  });

});

describe("formatPlacedAt", () => {
  test("reads in the shop's time zone", () => {
    expect(formatPlacedAt(new Date("2026-10-16T06:14:00Z"))).toBe("Oct 16, 2026 · 2:14 PM");
  });
});
