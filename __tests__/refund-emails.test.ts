import { expect, test, vi } from "vitest";

vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://shop.test");

import { renderRefundEmail } from "../lib/email/refund-emails";

const base = { orderId: 7, amountInCentavos: 35500, destinationMethod: "gcash" as const, link: "https://shop.test/account/refunds/ref_1" };

test("the three refund emails say where the money goes", () => {
  const started = renderRefundEmail("refund-started", base);
  expect(started.subject).toBe("Your ₱355 refund for Order #7 is on its way");
  expect(started.text.split("\n")[0]).toBe("₱355 is on its way back to your GCash.");
  const sent = renderRefundEmail("refund-sent", { ...base, destinationMethod: "bank-transfer" });
  expect(sent.subject).toBe("Your refund for Order #7 has been sent");
  expect(sent.text.split("\n")[0]).toBe("Your refund of ₱355 has been sent to your bank account.");
  const need = renderRefundEmail("refund-need-account", { ...base, destinationMethod: null });
  expect(need.subject).toBe("Tell us where to send your ₱355 refund");
  expect(need.text).toContain(base.link);
});
