import { expect, test, vi } from "vitest";

vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://shop.test");

import { renderRefundEmail } from "../lib/email/refund-emails";
import { loadRefundEmail } from "../lib/email/refund-emails";
import { orderRefunds } from "../lib/db/schema";
import { seedPaidOrder } from "./helpers/refund-fixtures";
import { createTestDatabase } from "./helpers/test-database";

const base = { orderId: 7, amountInCentavos: 35500, destinationMethod: "gcash" as const, link: "https://shop.test/account/refunds/ref_1" };

test("the three refund emails say where the money goes", () => {
  const started = renderRefundEmail("refund-started", base);
  expect(started.subject).toBe("Your ₱355.00 refund for Order #7 was approved");
  expect(started.text.split("\n")[0]).toBe("Your refund of ₱355.00 was approved. Our team will send it to your GCash.");
  expect(renderRefundEmail("refund-started", { ...base, destinationMasked: "•••••••4567" }).text.split("\n")[0]).toBe("Your refund of ₱355.00 was approved. Our team will send it to your GCash •••••••4567.");
  const sent = renderRefundEmail("refund-sent", { ...base, destinationMethod: "bank-transfer" });
  expect(sent.subject).toBe("Your refund for Order #7 has been sent");
  expect(sent.text.split("\n")[0]).toBe("Your refund of ₱355.00 has been sent to your bank account.");
  const need = renderRefundEmail("refund-need-account", { ...base, destinationMethod: null });
  expect(need.subject).toBe("Tell us where to send your ₱355.00 refund");
  expect(need.text).toContain(base.link);
});

test("a refund that kept the delivery fee says so, and why, in plain words", () => {
  const kept = { ...base, amountInCentavos: 38000, deliveryFeeKept: { amountInCentavos: 12000, reason: "Customer not home" } };
  const note = "The delivery fee of ₱120.00 is not refunded: the rider made the trip, but no one was home to receive the Order.";
  for (const kind of ["refund-started", "refund-sent", "refund-need-account"] as const) {
    expect(renderRefundEmail(kind, kept).text).toContain(note);
  }
  expect(renderRefundEmail("refund-started", { ...base, deliveryFeeKept: { amountInCentavos: 12000, reason: "Wrong or incomplete address" } }).text)
    .toContain("the address given was wrong or incomplete.");
  expect(renderRefundEmail("refund-started", { ...base, deliveryFeeKept: { amountInCentavos: 12000, reason: "Refused the item" } }).text)
    .toContain("the Order was refused at the door.");
  expect(renderRefundEmail("refund-started", base).text).not.toContain("delivery fee");
});

test("the saved refund carries the kept fee into the email, so a retry says the same", async () => {
  const client = await createTestDatabase();
  try {
    const { db, order } = await seedPaidOrder(client);
    await db.insert(orderRefunds).values({ id: "ref_1", orderId: order.id, customerId: "c1", source: "dispatched-cancellation", sourceId: "r1", amountInCentavos: 38000,
      rail: "xendit-refund", status: "pending", approvedByName: "Ana Reyes", deliveryFeeKeptInCentavos: 12000, deliveryFeeKeptReason: "Customer not home" });
    expect(await loadRefundEmail(db, "ref_1")).toMatchObject({ deliveryFeeKept: { amountInCentavos: 12000, reason: "Customer not home" } });
  } finally { await client.close(); }
});
