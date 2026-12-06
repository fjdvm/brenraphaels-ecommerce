import { beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({ availability: vi.fn(), place: vi.fn(), startOnlinePayment: vi.fn(), xenditConfig: vi.fn(() => null as unknown), payOnlineEmail: vi.fn(), after: vi.fn() }));
// Cash on Delivery is switched off in the shop (2026-12-06); these tests cover its kept code, switched on.
vi.mock("@/lib/orders/cod", async (original) => ({ ...(await original<typeof import("@/lib/orders/cod")>()), COD_ENABLED: true }));
vi.mock("@/lib/payments/xendit", () => ({ xenditConfig: mocks.xenditConfig, createXenditClient: () => ({}) }));
vi.mock("@/lib/site/site-url", () => ({ siteUrl: () => "https://shop.example.com" }));
vi.mock("@/lib/orders/online-payment", async (original) => ({
  ...(await original<typeof import("@/lib/orders/online-payment")>()),
  startOnlinePayment: mocks.startOnlinePayment,
}));
vi.mock("@/lib/orders/payment-availability", () => ({ fetchPaymentAvailability: mocks.availability }));
vi.mock("@/lib/customer/current-visitor", () => ({ requireCustomer: async () => ({ userId: "u1", email: "c@example.com", addresses: [] }) }));
vi.mock("@/lib/db", () => ({ getDatabase: () => ({}) }));
vi.mock("@/lib/audit/gateway", () => ({ writeAuditEvent: vi.fn() }));
vi.mock("@/lib/email/order-placed-email", () => ({ sendOrderPlacedEmail: vi.fn(), sendPayOnlineEmail: mocks.payOnlineEmail }));
vi.mock("@/lib/orders/staff-signal", () => ({ scheduleOrdersChanged: vi.fn() }));
vi.mock("@/lib/notifications/gateway", () => ({ sendOrderPlacedSignal: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("@/lib/orders/orders", async (original) => ({
  ...(await original<typeof import("@/lib/orders/orders")>()),
  createOrderStore: () => ({}),
  placeOrderAndNotify: mocks.place,
}));

import { addCheckoutAddress, placeOrder } from "@/app/(site)/(protected)/checkout/actions";
import { OUTSIDE_DELIVERY_AREA_MESSAGE } from "@/lib/orders/delivery-area";
import { listBarangays, listCities, listProvinces, listRegions } from "@/lib/psgc";

beforeEach(() => { vi.clearAllMocks(); mocks.xenditConfig.mockReturnValue(null); mocks.place.mockResolvedValue({ id: 5 }); mocks.after.mockImplementation((task: () => unknown) => { void task(); }); });

describe("placeOrder and payment method availability", () => {
  test("refuses a prepaid method the shop has switched off, without placing the Order", async () => {
    mocks.availability.mockResolvedValue({ "cash-on-delivery": true, gcash: false, maya: true, "bank-transfer": true });
    await expect(placeOrder({ fulfillmentMethod: "delivery", addressId: 1, paymentMethod: "gcash" })).rejects.toThrow("GCash can't be used right now. Choose another payment method, or try again shortly.");
    expect(mocks.place).not.toHaveBeenCalled();
  });

  test("refuses Pickup without placing the Order, even for Cash on Delivery", async () => {
    await expect(placeOrder({ fulfillmentMethod: "pickup", paymentMethod: "cash-on-delivery", addressId: 1 })).rejects.toThrow("Pickup is no longer offered. Choose Delivery.");
    expect(mocks.place).not.toHaveBeenCalled();
  });

  test("Cash on Delivery is still a Delivery Order", async () => {
    await placeOrder({ fulfillmentMethod: "delivery", addressId: 1, paymentMethod: "cash-on-delivery" });
    expect(mocks.place).toHaveBeenCalledWith("u1", "c@example.com", expect.objectContaining({ fulfillmentMethod: "delivery", paymentMethod: "cash-on-delivery", addressId: 1, payFirst: false }), expect.anything());
  });

  test("places an Order with a method that is on", async () => {
    mocks.availability.mockResolvedValue({ "cash-on-delivery": true, gcash: true, maya: true, "bank-transfer": true });
    await expect(placeOrder({ fulfillmentMethod: "delivery", addressId: 1, paymentMethod: "maya" })).resolves.toMatchObject({ orderId: 5 });
  });

  test("Cash on Delivery never asks CREOMS", async () => {
    await placeOrder({ fulfillmentMethod: "delivery", addressId: 1, paymentMethod: "cash-on-delivery" });
    expect(mocks.availability).not.toHaveBeenCalled();
    expect(mocks.place).toHaveBeenCalled();
  });
});

describe("placeOrder pays first online", () => {
  beforeEach(() => {
    mocks.availability.mockResolvedValue({ "cash-on-delivery": true, gcash: true, maya: true, "bank-transfer": true });
    mocks.xenditConfig.mockReturnValue({ secretKey: "xnd_development_k", webhookToken: "t", baseUrl: "https://api.xendit.co" });
  });

  test("an online method is placed pay first and comes back with Xendit's page, which returns to the Order", async () => {
    mocks.startOnlinePayment.mockResolvedValue({ invoiceUrl: "https://checkout-staging.xendit.co/web/inv_1" });
    await expect(placeOrder({ fulfillmentMethod: "delivery", addressId: 1, paymentMethod: "gcash" })).resolves.toEqual({ orderId: 5, invoiceUrl: "https://checkout-staging.xendit.co/web/inv_1" });
    expect(mocks.place).toHaveBeenCalledWith("u1", "c@example.com", expect.objectContaining({ payFirst: true }), expect.anything());
    expect(mocks.startOnlinePayment.mock.calls[0][2]).toMatchObject({ customerId: "u1", orderId: 5, returnUrl: "https://shop.example.com/checkout/placed/5" });
    // The Customer goes straight to Xendit: no "Pay now" email, only the receipt once Xendit reports it paid.
    expect(mocks.payOnlineEmail).not.toHaveBeenCalled();
  });

  test("when Xendit cannot open a page the Order is kept and the Customer lands on Pay now", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.startOnlinePayment.mockRejectedValue(new Error("Xendit down"));
    await expect(placeOrder({ fulfillmentMethod: "delivery", addressId: 1, paymentMethod: "maya" })).resolves.toEqual({ orderId: 5 });
    expect(mocks.payOnlineEmail).toHaveBeenCalledWith("c@example.com", { id: 5 });
  });

  test("Cash on Delivery is never pay first, even with Xendit on", async () => {
    await expect(placeOrder({ fulfillmentMethod: "delivery", addressId: 1, paymentMethod: "cash-on-delivery" })).resolves.toEqual({ orderId: 5 });
    expect(mocks.place).toHaveBeenCalledWith("u1", "c@example.com", expect.objectContaining({ payFirst: false }), expect.anything());
    expect(mocks.startOnlinePayment).not.toHaveBeenCalled();
  });
});

describe("addCheckoutAddress and the delivery area", () => {
  async function form(regionName: string, provinceName?: string) {
    const region = listRegions().find((r) => r.name === regionName)!;
    const province = listProvinces(region.code).find((p) => provinceName === undefined || p.name === provinceName)!;
    const city = listCities(region.code, province.code)[0];
    const barangay = (await listBarangays(region.code, city.code))[0];
    const data = new FormData();
    for (const [key, value] of Object.entries({ label: "Home", street: "1 Main St", postalCode: "1870", country: "Philippines",
      regionCode: region.code, provinceCode: province.code, cityCode: city.code, barangayCode: barangay.code })) data.set(key, value);
    return data;
  }

  test("refuses an Address outside NCR and Rizal", async () => {
    await expect(addCheckoutAddress({}, await form("CALABARZON", "Cavite"))).resolves.toEqual({ fieldErrors: { address: [OUTSIDE_DELIVERY_AREA_MESSAGE] } });
  });
});
