import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { ALL_PAYMENT_METHODS_AVAILABLE } from "@/lib/orders/payment-methods";
import { COD_ONLY, fetchPaymentAvailability } from "@/lib/orders/payment-availability";

const fetchMock = vi.fn();
beforeEach(() => { vi.stubGlobal("fetch", fetchMock); vi.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); fetchMock.mockReset(); });

describe("fetchPaymentAvailability", () => {
  test("with Xendit set up, GCash, Maya and bank are all offered (paid on Xendit's page)", async () => {
    vi.stubEnv("XENDIT_SECRET_KEY", "xnd_development_key");
    vi.stubEnv("XENDIT_WEBHOOK_TOKEN", "token");
    expect(await fetchPaymentAvailability()).toEqual(ALL_PAYMENT_METHODS_AVAILABLE);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("without Xendit only Cash on Delivery is offered: manual payment proofs are retired, so there is no other way to pay", async () => {
    vi.stubEnv("XENDIT_SECRET_KEY", "");
    vi.stubEnv("CREOMS_URL", "https://creoms.test");
    vi.stubEnv("CREOMS_SERVICE_SECRET", "s".repeat(40));
    expect(await fetchPaymentAvailability()).toEqual(COD_ONLY);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
