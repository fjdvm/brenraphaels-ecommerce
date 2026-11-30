
import { createHmac, randomUUID } from "node:crypto";

/**
 * Lalamove API v3 for the Philippines market. Every request is signed with HMAC-SHA256 over
 * `<time>\r\n<METHOD>\r\n<path>\r\n\r\n<body>`. Only the storefront holds the keys; CREOMS books through
 * the internal API. The keys are sandbox keys for this project, so no real rider is sent.
 */

export type LalamoveConfig = { apiKey: string; apiSecret: string; baseUrl: string };
export type Point = { lat: number; lng: number; address: string };
export type Quote = { quotationId: string; priceInCentavos: number; expiresAt: Date; stopIds: [string, string] };
export type Booking = { orderId: string; status: string; shareLink: string | null; priceInCentavos: number; driverId: string | null };
export type Driver = { name: string | null; phone: string | null; plate: string | null };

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

    async getOrder(orderId: string): Promise<Booking> {
      const data = await call<{ orderId: string; status: string; shareLink?: string; priceBreakdown: { total: string }; driverId?: string }>(
        "GET", `/v3/orders/${encodeURIComponent(orderId)}`,
      );
      return toBooking(data);
    },

    async getDriver(orderId: string, driverId: string): Promise<Driver> {
      const data = await call<{ name?: string; phone?: string; plateNumber?: string }>(
        "GET", `/v3/orders/${encodeURIComponent(orderId)}/drivers/${encodeURIComponent(driverId)}`,
      );
      return { name: data.name ?? null, phone: data.phone ?? null, plate: data.plateNumber ?? null };
    },

    async cancelOrder(orderId: string): Promise<void> {
      await call("DELETE", `/v3/orders/${encodeURIComponent(orderId)}`);
    },

    async setWebhook(url: string): Promise<void> {
      await call("PATCH", "/v3/webhook", { data: { url } });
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
