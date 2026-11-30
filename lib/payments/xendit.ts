import { timingSafeEqual } from "node:crypto";

/**
 * Xendit Invoices (Payment Links). The Customer pays on Xendit's hosted page; Xendit tells us by webhook.
 * Only the storefront holds the keys. This project runs on test keys (`xnd_development_…`), so no real money moves.
 */

export type XenditConfig = { secretKey: string; webhookToken: string; baseUrl: string };
export type XenditInvoice = {
  id: string;
  externalId: string;
  status: string;
  amountInCentavos: number;
  invoiceUrl: string;
  expiresAt: Date;
  paidAt: Date | null;
  paidAmountInCentavos: number | null;
  paymentChannel: string | null;
};

/** One line of the shop's Xendit ledger (payments, top-ups, refunds, payouts), amounts in centavos. */
export type XenditTransaction = {
  id: string;
  type: string;
  status: string;
  amountInCentavos: number;
  currency: string;
  cashflow: "MONEY_IN" | "MONEY_OUT" | null;
  channelCode: string | null;
  channelCategory: string | null;
  referenceId: string | null;
  createdAt: Date;
};

/** At most this many ledger lines per read (Xendit pages 50 at a time). */
export const MAX_TRANSACTIONS = 500;
const TRANSACTIONS_PAGE = 50;

type RawTransaction = {
  id: string; type: string; status: string; amount: number; currency: string; cashflow?: string;
  channel_code?: string | null; channel_category?: string | null; reference_id?: string | null; created: string;
};

function toTransaction(raw: RawTransaction): XenditTransaction {
  return {
    id: raw.id,
    type: raw.type,
    status: raw.status,
    amountInCentavos: toCentavos(raw.amount),
    currency: raw.currency,
    cashflow: raw.cashflow === "MONEY_IN" || raw.cashflow === "MONEY_OUT" ? raw.cashflow : null,
    channelCode: raw.channel_code || null,
    channelCategory: raw.channel_category || null,
    referenceId: raw.reference_id || null,
    createdAt: new Date(raw.created),
  };
}

export class XenditError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "XenditError";
  }
}

const TIMEOUT_MS = 10_000;

/** Null when a key is missing: online payment is then unavailable and the Customer is told so. */
export function xenditConfig(env: Record<string, string | undefined> = process.env): XenditConfig | null {
  const secretKey = env.XENDIT_SECRET_KEY?.trim();
  const webhookToken = env.XENDIT_WEBHOOK_TOKEN?.trim();
  if (!secretKey || !webhookToken) return null;
  return { secretKey, webhookToken, baseUrl: "https://api.xendit.co" };
}

/** Test keys start with `xnd_development_`; the pages say "Test payment" while they are in use. */
export function isTestMode(config: XenditConfig | null): boolean {
  return config?.secretKey.startsWith("xnd_development_") ?? false;
}

/** Constant-time comparison of the `x-callback-token` header. */
export function verifyCallbackToken(config: XenditConfig, header: string | null): boolean {
  if (!header) return false;
  const expected = Buffer.from(config.webhookToken);
  const received = Buffer.from(header);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

/** Each Order's invoices carry this external id; the webhook maps it back. */
export const externalIdFor = (orderId: number) => `order-${orderId}`;
export function orderIdFromExternalId(externalId: string): number | null {
  const match = /^order-(\d+)(?:-\d+)?$/.exec(externalId);
  return match ? Number(match[1]) : null;
}

/** The channel the Customer chose at checkout; bank transfer leaves every enabled channel open. */
const CHANNELS: Record<string, string[] | undefined> = { gcash: ["GCASH"], maya: ["PAYMAYA"], "bank-transfer": undefined };

type RawInvoice = {
  id: string; external_id: string; status: string; amount: number; invoice_url: string; expiry_date: string;
  paid_at?: string; paid_amount?: number; payment_channel?: string;
};

const toCentavos = (pesos: number) => Math.round(pesos * 100);

function toInvoice(raw: RawInvoice): XenditInvoice {
  return {
    id: raw.id,
    externalId: raw.external_id,
    status: raw.status,
    amountInCentavos: toCentavos(raw.amount),
    invoiceUrl: raw.invoice_url,
    expiresAt: new Date(raw.expiry_date),
    paidAt: raw.paid_at ? new Date(raw.paid_at) : null,
    paidAmountInCentavos: raw.paid_amount === undefined ? null : toCentavos(raw.paid_amount),
    paymentChannel: raw.payment_channel ?? null,
  };
}

export function createXenditClient(config: XenditConfig, fetcher: typeof fetch = fetch) {
  const authorization = `Basic ${Buffer.from(`${config.secretKey}:`).toString("base64")}`;

  async function call<T>(method: "GET" | "POST", path: string, payload?: unknown): Promise<T> {
    const response = await fetcher(`${config.baseUrl}${path}`, {
      method,
      headers: { Authorization: authorization, ...(payload ? { "Content-Type": "application/json" } : {}) },
      body: payload ? JSON.stringify(payload) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json = (await response.json().catch(() => ({}))) as T & { message?: string; error_code?: string };
    if (!response.ok) throw new XenditError(json.message || json.error_code || `Xendit answered ${response.status}.`, response.status);
    return json;
  }

  return {
    async createInvoice(input: {
      orderId: number;
      /** A retry after an expired or failed invoice gets its own external id suffix. */
      attempt: number;
      amountInCentavos: number;
      paymentMethod: string;
      expiresAt: Date;
      customerEmail?: string;
      returnUrl: string;
      description: string;
    }): Promise<XenditInvoice> {
      const seconds = Math.floor((input.expiresAt.getTime() - Date.now()) / 1000);
      if (seconds < 60) throw new XenditError("The payment deadline has passed.");
      const body = {
        external_id: input.attempt > 1 ? `${externalIdFor(input.orderId)}-${input.attempt}` : externalIdFor(input.orderId),
        amount: input.amountInCentavos / 100,
        currency: "PHP",
        description: input.description,
        invoice_duration: seconds,
        success_redirect_url: input.returnUrl,
        failure_redirect_url: input.returnUrl,
        ...(input.customerEmail ? { payer_email: input.customerEmail } : {}),
      };
      const channels = CHANNELS[input.paymentMethod];
      try {
        return toInvoice(await call<RawInvoice>("POST", "/v2/invoices", channels ? { ...body, payment_methods: channels } : body));
      } catch (error) {
        // A channel not switched on for this account is refused; fall back to every channel that is on.
        if (!channels || !(error instanceof XenditError) || error.status !== 400) throw error;
        return toInvoice(await call<RawInvoice>("POST", "/v2/invoices", body));
      }
    },

    async getInvoice(id: string): Promise<XenditInvoice> {
      return toInvoice(await call<RawInvoice>("GET", `/v2/invoices/${encodeURIComponent(id)}`));
    },

    /** Newest first, created in [from, to); stops at MAX_TRANSACTIONS and says whether more were left. */
    async listTransactions(range: { from?: Date; to?: Date } = {}): Promise<{ transactions: XenditTransaction[]; truncated: boolean }> {
      const transactions: XenditTransaction[] = [];
      let afterId: string | undefined;
      for (;;) {
        const query = new URLSearchParams({ limit: String(TRANSACTIONS_PAGE), sort_by: "created", sort_order: "desc" });
        if (range.from) query.set("created[gte]", range.from.toISOString());
        if (range.to) query.set("created[lt]", range.to.toISOString());
        if (afterId) query.set("after_id", afterId);
        const page = await call<{ data?: RawTransaction[]; has_more?: boolean }>("GET", `/transactions?${query}`);
        const data = page.data ?? [];
        transactions.push(...data.map(toTransaction));
        if (!page.has_more || data.length === 0) return { transactions, truncated: false };
        if (transactions.length >= MAX_TRANSACTIONS) return { transactions: transactions.slice(0, MAX_TRANSACTIONS), truncated: true };
        afterId = data[data.length - 1].id;
      }
    },

    /** The cash balance Xendit holds for the shop, in centavos. */
    async getBalance(): Promise<number> {
      const body = await call<{ balance?: number }>("GET", "/balance?account_type=CASH");
      if (typeof body.balance !== "number" || !Number.isFinite(body.balance)) throw new XenditError("Xendit answered without a balance.");
      return toCentavos(body.balance);
    },
  };
}

export type XenditClient = ReturnType<typeof createXenditClient>;
