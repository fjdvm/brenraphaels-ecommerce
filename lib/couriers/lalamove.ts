
import { createHmac, randomUUID } from "node:crypto";

import { isLalamoveSandbox, sandboxRider } from "./sandbox-riders";

/**
 * Lalamove API v3 for the Philippines market. Every request is signed with HMAC-SHA256 over
 * `<time>\r\n<METHOD>\r\n<path>\r\n\r\n<body>`. Only the storefront holds the keys; CREOMS books through
 * the internal API. The keys are sandbox keys for this project, so no real rider is sent.
 */

export type LalamoveConfig = { apiKey: string; apiSecret: string; baseUrl: string };
export type Point = { lat: number; lng: number; address: string };
export type Quote = { quotationId: string; priceInCentavos: number; expiresAt: Date; stopIds: [string, string] };
export type Booking = { orderId: string; status: string; shareLink: string | null; priceInCentavos: number; driverId: string | null };
export type Driver = {
  name: string | null; phone: string | null; plate: string | null;
  photo?: string | null;
  /** The rider's last reported position; Lalamove has no location webhook, so this is read on request. */
  location?: { lat: number; lng: number; updatedAt: Date | null } | null;
};
/** A stop as Lalamove reports it, with its proof of delivery once the rider completes it. */
export type Stop = {
  lat: number | null; lng: number | null; address: string | null;
  /** FAILED with `failedAt` when the rider could not deliver (recipient unreachable), seen in the sandbox on 2026-12-06. */
  pod: { status: string; image: string | null; deliveredAt: Date | null; failedAt?: Date | null } | null;
};
/** Everything Lalamove reports about one booking, for CREOMS's read-only Delivery page. */
export type OrderDetails = Booking & {
  stops: Stop[];
  distanceMeters: number | null;
  price: { base: number | null; extraMileage: number | null; surcharge: number | null; total: number };
};

export class LalamoveError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "LalamoveError";
  }
}

const TIMEOUT_MS = 10_000;

/** Null when any key is missing: the shop then quotes the Delivery fee by hand as before. */
export function lalamoveConfig(env: Record<string, string | undefined> = process.env): LalamoveConfig | null {
  const apiKey = env.LALAMOVE_API_KEY?.trim();
  const apiSecret = env.LALAMOVE_API_SECRET?.trim();
  const baseUrl = (env.LALAMOVE_BASE_URL?.trim() || "https://rest.sandbox.lalamove.com").replace(/\/+$/, "");
  if (!apiKey || !apiSecret) return null;
  return { apiKey, apiSecret, baseUrl };
}

export function lalamoveSignature(secret: string, time: string, method: string, path: string, body: string): string {
  return createHmac("sha256", secret).update(`${time}\r\n${method}\r\n${path}\r\n\r\n${body}`).digest("hex");
}

/** "120.50" pesos → 12050 centavos, without floating-point drift. */
export function pesosToCentavos(amount: string | number): number {
  const text = String(amount).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) throw new LalamoveError(`Unexpected amount "${text}" from Lalamove.`);
  const [whole, fraction = ""] = text.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

/** Lalamove wants E.164; a local 09xx number becomes +639xx. */
export function toE164(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("63")) return `+${digits}`;
  if (digits.startsWith("0")) return `+63${digits.slice(1)}`;
  return `+63${digits}`;
}

type Fetch = typeof fetch;

export function createLalamoveClient(config: LalamoveConfig, fetcher: Fetch = fetch, now: () => number = Date.now) {
  async function call<T>(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, payload?: unknown): Promise<T> {
    const body = payload === undefined ? "" : JSON.stringify(payload);
    const time = String(now());
    const signature = lalamoveSignature(config.apiSecret, time, method, path, body);
    const response = await fetcher(`${config.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `hmac ${config.apiKey}:${time}:${signature}`,
        Market: "PH",
        "Request-ID": randomUUID(),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body || undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await response.text();
    const json = text ? (JSON.parse(text) as { data?: T; errors?: { id?: string; message?: string }[] }) : {};
    if (!response.ok) {
      const reason = json.errors?.map((error) => error.message ?? error.id).filter(Boolean).join("; ");
      throw new LalamoveError(reason || `Lalamove answered ${response.status}.`, response.status);
    }
    return json.data as T;
  }

  return {
    async quote(pickup: Point, dropOff: Point, serviceType = "MOTORCYCLE"): Promise<Quote> {
      const data = await call<{
        quotationId: string; expiresAt: string;
        priceBreakdown: { total: string; currency: string };
        stops: { stopId: string }[];
      }>("POST", "/v3/quotations", {
        data: {
          serviceType,
          language: "en_PH",
          stops: [pickup, dropOff].map((point) => ({
            coordinates: { lat: String(point.lat), lng: String(point.lng) },
            address: point.address,
          })),
        },
      });
      if (data.priceBreakdown.currency !== "PHP") throw new LalamoveError("Lalamove quoted in a currency other than PHP.");
      return {
        quotationId: data.quotationId,
        priceInCentavos: pesosToCentavos(data.priceBreakdown.total),
        expiresAt: new Date(data.expiresAt),
        stopIds: [data.stops[0].stopId, data.stops[1].stopId],
      };
    },

    async placeOrder(input: {
      quote: Quote;
      sender: { name: string; phone: string };
      recipient: { name: string; phone: string; remarks?: string };
      orderReference: string;
    }): Promise<Booking> {
      const data = await call<{ orderId: string; status: string; shareLink?: string; priceBreakdown: { total: string }; driverId?: string }>(
        "POST", "/v3/orders", {
          data: {
            quotationId: input.quote.quotationId,
            sender: { stopId: input.quote.stopIds[0], name: input.sender.name, phone: toE164(input.sender.phone) },
            recipients: [{
              stopId: input.quote.stopIds[1], name: input.recipient.name, phone: toE164(input.recipient.phone),
              remarks: input.recipient.remarks ?? "",
            }],
            isPODEnabled: true,
            metadata: { orderReference: input.orderReference },
          },
        },
      );
      return toBooking(data);
    },

    async getOrder(orderId: string): Promise<OrderDetails> {
      const data = await call<RawOrder>("GET", `/v3/orders/${encodeURIComponent(orderId)}`);
      return toDetails(data);
    },

    async getDriver(orderId: string, driverId: string): Promise<Driver> {
      const data = await call<{
        name?: string; phone?: string; plateNumber?: string; photo?: string;
        coordinates?: { lat?: string | number; lng?: string | number; updatedAt?: string };
      }>("GET", `/v3/orders/${encodeURIComponent(orderId)}/drivers/${encodeURIComponent(driverId)}`);
      const lat = toNumber(data.coordinates?.lat);
      const lng = toNumber(data.coordinates?.lng);
      // Sandbox gives every booking the same test driver; show one of the stand-in riders instead.
      const standIn = isLalamoveSandbox(config.baseUrl) ? sandboxRider(orderId) : null;
      return {
        name: standIn?.name ?? data.name ?? null, phone: standIn?.phone ?? data.phone ?? null, plate: standIn?.plate ?? data.plateNumber ?? null,
        photo: data.photo && /^https:\/\//.test(data.photo) ? data.photo : null,
        location: lat !== null && lng !== null ? { lat, lng, updatedAt: toDate(data.coordinates?.updatedAt) } : null,
      };
    },

    async cancelOrder(orderId: string): Promise<void> {
      await call("DELETE", `/v3/orders/${encodeURIComponent(orderId)}`);
    },

    async setWebhook(url: string): Promise<void> {
      await call("PATCH", "/v3/webhook", { data: { url } });
    },
  };
}

type RawOrder = {
  orderId: string; status: string; shareLink?: string; driverId?: string;
  priceBreakdown: { total: string; base?: string; extraMileage?: string; surcharge?: string };
  distance?: { value?: string | number; unit?: string };
  stops?: {
    coordinates?: { lat?: string | number; lng?: string | number }; address?: string;
    POD?: { status?: string; image?: string; deliveredAt?: string; failedAt?: string };
  }[];
};

function toNumber(value: string | number | undefined): number | null {
  if (value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function toDate(value: string | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function optionalCentavos(amount: string | undefined): number | null {
  if (amount === undefined) return null;
  try { return pesosToCentavos(amount); } catch { return null; }
}

function toDetails(data: RawOrder): OrderDetails {
  const distance = toNumber(data.distance?.value);
  return {
    ...toBooking(data),
    stops: (data.stops ?? []).map((stop) => ({
      lat: toNumber(stop.coordinates?.lat),
      lng: toNumber(stop.coordinates?.lng),
      address: stop.address ?? null,
      pod: stop.POD?.status ? {
        status: stop.POD.status,
        image: stop.POD.image && /^https:\/\//.test(stop.POD.image) ? stop.POD.image : null,
        deliveredAt: toDate(stop.POD.deliveredAt),
        failedAt: toDate(stop.POD.failedAt),
      } : null,
    })),
    distanceMeters: distance === null ? null : data.distance?.unit === "km" ? Math.round(distance * 1000) : Math.round(distance),
    price: {
      base: optionalCentavos(data.priceBreakdown.base),
      extraMileage: optionalCentavos(data.priceBreakdown.extraMileage),
      surcharge: optionalCentavos(data.priceBreakdown.surcharge),
      total: pesosToCentavos(data.priceBreakdown.total),
    },
  };
}

function toBooking(data: { orderId: string; status: string; shareLink?: string; priceBreakdown: { total: string }; driverId?: string }): Booking {
  const link = data.shareLink && /^https:\/\//.test(data.shareLink) ? data.shareLink : null;
  return {
    orderId: data.orderId,
    status: data.status,
    shareLink: link,
    priceInCentavos: pesosToCentavos(data.priceBreakdown.total),
    driverId: data.driverId && data.driverId !== "" ? data.driverId : null,
  };
}

export type LalamoveClient = ReturnType<typeof createLalamoveClient>;
