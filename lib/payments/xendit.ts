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

/**
 * Every `types` value Xendit's List Transactions filters by (checked one by one on 2026-12-08). Its validation message
 * also names REMITTANCE_COLLECTION, but filtering by it answers 400 "invalid transaction type to filter".
 */
export const TRANSACTION_TYPES = [
  "PAYMENT", "TOPUP", "REFUND", "DISBURSEMENT", "BATCH_DISBURSEMENT", "WITHDRAWAL", "TRANSFER", "TRANSFER_IN",
  "TRANSFER_OUT", "PLATFORM_FEE", "CASHBACK", "REMITTANCE", "REMITTANCE_PAYOUT", "IN_PERSON_PAYMENT", "CONVERSION", "OTHER",
] as const;

export type XenditTransactionList = {
  transactions: XenditTransaction[];
  truncated: boolean;
  /** Xendit could not list its PAYMENT lines (a fault on its side); online payments come from the shop's own records. */
  paymentsUnlisted: boolean;
  /** Every type Xendit could not list on its side, so left out of `transactions`. */
  unlistedTypes: string[];
};

/** A fault on Xendit's side (5xx), as opposed to a rate limit, a refused key or no answer at all. */
const xenditFault = (error: unknown) => error instanceof XenditError && (error.status ?? 0) >= 500;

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

/** One Xendit transaction in full, for CREOMS's transaction page. Amounts in centavos. */
export type XenditTransactionDetail = XenditTransaction & {
  productId: string | null;
  accountIdentifier: string | null;
  netAmountInCentavos: number | null;
  /** PENDING, EARLY_SETTLED or SETTLED; null for money out. */
  settlementStatus: string | null;
  estimatedSettlementAt: Date | null;
  updatedAt: Date | null;
  fee: { xenditFeeInCentavos: number; vatInCentavos: number; withholdingTaxInCentavos: number; thirdPartyWithholdingTaxInCentavos: number; status: string | null } | null;
  /** Payments API ids; each is null when Xendit leaves it out. */
  paymentRequestId: string | null;
  captureId: string | null;
  paymentLinkId: string | null;
  reusablePaymentLinkId: string | null;
};

type RawTransactionDetail = RawTransaction & {
  product_id?: string | null; account_identifier?: string | null; net_amount?: number | null; settlement_status?: string | null;
  estimated_settlement_time?: string | null; updated?: string | null;
  fee?: { xendit_fee?: number; value_added_tax?: number; xendit_withholding_tax?: number; third_party_withholding_tax?: number; status?: string } | null;
  product_data?: { capture_id?: string | null; payment_request_id?: string | null; payment_link_id?: string | null; reusable_payment_link_id?: string | null } | null;
};

const money = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? toCentavos(value) : 0);
const date = (value: unknown) => (typeof value === "string" && !Number.isNaN(new Date(value).getTime()) ? new Date(value) : null);

function toTransactionDetail(raw: RawTransactionDetail): XenditTransactionDetail {
  return {
    ...toTransaction(raw),
    productId: raw.product_id || null,
    accountIdentifier: raw.account_identifier || null,
    netAmountInCentavos: typeof raw.net_amount === "number" ? toCentavos(raw.net_amount) : null,
    settlementStatus: raw.settlement_status || null,
    estimatedSettlementAt: date(raw.estimated_settlement_time),
    updatedAt: date(raw.updated),
    fee: raw.fee ? {
      xenditFeeInCentavos: money(raw.fee.xendit_fee),
      vatInCentavos: money(raw.fee.value_added_tax),
      withholdingTaxInCentavos: money(raw.fee.xendit_withholding_tax),
      thirdPartyWithholdingTaxInCentavos: money(raw.fee.third_party_withholding_tax),
      status: raw.fee.status || null,
    } : null,
    paymentRequestId: raw.product_data?.payment_request_id || null,
    captureId: raw.product_data?.capture_id || null,
    paymentLinkId: raw.product_data?.payment_link_id || null,
    reusablePaymentLinkId: raw.product_data?.reusable_payment_link_id || null,
  };
}

/**
 * What the payment provider reported for a v3 payment request. Only what Staff need to match it with the provider:
 * the payer's account is masked to its last four digits and the payer's name is never read.
 */
export type XenditPaymentDetail = {
  paymentId: string | null;
  status: string | null;
  description: string | null;
  /** The receipt number the provider (GCash, Maya…) gave the payer. */
  receiptId: string | null;
  issuerName: string | null;
  payerAccountLast4: string | null;
};

type RawPaymentRequest = {
  description?: string | null; status?: string | null; latest_payment_id?: string | null;
  latest_payment?: { payment_id?: string | null; status?: string | null; payment_details?: { receipt_id?: string | null; issuer_name?: string | null; payer_account_number?: string | null } | null } | null;
};

function toPaymentDetail(raw: RawPaymentRequest): XenditPaymentDetail {
  const details = raw.latest_payment?.payment_details;
  const account = details?.payer_account_number?.replace(/\s/g, "");
  return {
    paymentId: raw.latest_payment?.payment_id || raw.latest_payment_id || null,
    status: raw.latest_payment?.status || raw.status || null,
    description: raw.description || null,
    receiptId: details?.receipt_id || null,
    issuerName: details?.issuer_name || null,
    payerAccountLast4: account ? account.slice(-4) : null,
  };
}

/** A Refund API refund (money back to the e-wallet that paid an invoice), amounts in centavos. */
export type XenditRefund = { id: string; referenceId: string; status: string; amountInCentavos: number; failureCode: string | null };
/** A payout (money sent to an account), amounts in centavos. Status: ACCEPTED, REQUESTED, SUCCEEDED, FAILED, CANCELLED or REVERSED. */
export type XenditPayout = XenditRefund;

type RawMoneyBack = { id: string; reference_id?: string | null; status: string; amount: number; failure_code?: string | null };
const toMoneyBack = (raw: RawMoneyBack): XenditRefund => ({
  id: raw.id,
  referenceId: raw.reference_id ?? "",
  status: raw.status,
  amountInCentavos: toCentavos(raw.amount),
  failureCode: raw.failure_code || null,
});

export class XenditError extends Error {
  /** Xendit's HTTP status and `error_code` (such as RATE_LIMIT_EXCEEDED), when Xendit answered with an error. */
  constructor(message: string, readonly status?: number, readonly code?: string) {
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

  async function call<T>(method: "GET" | "POST", path: string, payload?: unknown, extraHeaders: Record<string, string> = {}): Promise<T> {
    const response = await fetcher(`${config.baseUrl}${path}`, {
      method,
      headers: { Authorization: authorization, ...(payload ? { "Content-Type": "application/json" } : {}), ...extraHeaders },
      body: payload ? JSON.stringify(payload) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json = (await response.json().catch(() => ({}))) as T & { message?: string; error_code?: string };
    if (!response.ok) throw new XenditError(json.message || json.error_code || `Xendit answered ${response.status}.`, response.status, json.error_code);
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
      /** Our own id for an invoice that is not the Order's payment, such as a redelivery fee (`redeliver-<id>-<n>`). */
      externalId?: string;
    }): Promise<XenditInvoice> {
      const seconds = Math.floor((input.expiresAt.getTime() - Date.now()) / 1000);
      if (seconds < 60) throw new XenditError("The payment deadline has passed.");
      const body = {
        external_id: input.externalId ?? (input.attempt > 1 ? `${externalIdFor(input.orderId)}-${input.attempt}` : externalIdFor(input.orderId)),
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

    /** Closes an unpaid invoice so its page no longer takes payment (Xendit's "expire" call). */
    async expireInvoice(id: string): Promise<XenditInvoice> {
      return toInvoice(await call<RawInvoice>("POST", `/invoices/${encodeURIComponent(id)}/expire!`));
    },

    async getInvoice(id: string): Promise<XenditInvoice> {
      return toInvoice(await call<RawInvoice>("GET", `/v2/invoices/${encodeURIComponent(id)}`));
    },

    /**
     * Created in [from, to), in Xendit's own order (by created date); stops at MAX_TRANSACTIONS and says whether more
     * were left. Only parameters Xendit's List Transactions documents are sent: it has `created[gte]` and
     * `created[lte]` (no `created[lt]`) and no sort parameters, so the end is sent as `to` minus one millisecond.
     *
     * Xendit's list answers 500 for any period holding a record it cannot read on its side (two PAYMENT records in the
     * test account since 2026-12-08), while every type listed on its own still answers. So when the whole list fails
     * on Xendit's side, each type is listed on its own, one call after another (Xendit reads only the first `types`
     * value): a type that still fails on Xendit's side is left out and named in `unlistedTypes`, so the rest of the
     * ledger still syncs. A rate limit or a refused key still fails the whole read, as does every type failing.
     */
    async listTransactions(range: { from?: Date; to?: Date } = {}): Promise<XenditTransactionList> {
      async function listPages(type?: string): Promise<{ transactions: XenditTransaction[]; truncated: boolean }> {
        const transactions: XenditTransaction[] = [];
        let afterId: string | undefined;
        for (;;) {
          const query = new URLSearchParams({ limit: String(TRANSACTIONS_PAGE) });
          if (type) query.set("types", type);
          if (range.from) query.set("created[gte]", range.from.toISOString());
          if (range.to) query.set("created[lte]", new Date(range.to.getTime() - 1).toISOString());
          if (afterId) query.set("after_id", afterId);
          const page = await call<{ data?: RawTransaction[]; has_more?: boolean }>("GET", `/transactions?${query}`);
          const data = page.data ?? [];
          transactions.push(...data.map(toTransaction));
          if (!page.has_more || data.length === 0) return { transactions, truncated: false };
          if (transactions.length >= MAX_TRANSACTIONS) return { transactions: transactions.slice(0, MAX_TRANSACTIONS), truncated: true };
          afterId = data[data.length - 1].id;
        }
      }

      let firstError: unknown;
      try {
        return { ...(await listPages()), paymentsUnlisted: false, unlistedTypes: [] };
      } catch (error) {
        if (!xenditFault(error)) throw error;
        firstError = error;
      }

      const transactions: XenditTransaction[] = [];
      const unlistedTypes: string[] = [];
      let truncated = false;
      for (const type of TRANSACTION_TYPES) {
        try {
          const listed = await listPages(type);
          transactions.push(...listed.transactions);
          truncated ||= listed.truncated;
        } catch (error) {
          if (!xenditFault(error)) throw error;
          unlistedTypes.push(type);
        }
      }
      if (unlistedTypes.length === TRANSACTION_TYPES.length) throw firstError;
      transactions.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1));
      return {
        transactions: transactions.slice(0, MAX_TRANSACTIONS),
        truncated: truncated || transactions.length > MAX_TRANSACTIONS,
        paymentsUnlisted: unlistedTypes.includes("PAYMENT"),
        unlistedTypes,
      };
    },

    /** One transaction in full: fee, net amount, settlement and the Payments API ids. */
    async getTransaction(id: string): Promise<XenditTransactionDetail> {
      return toTransactionDetail(await call<RawTransactionDetail>("GET", `/transactions/${encodeURIComponent(id)}`));
    },

    /** The v3 payment request behind a transaction: the provider's receipt number and the payer's masked account. */
    async getPaymentRequest(id: string): Promise<XenditPaymentDetail> {
      return toPaymentDetail(await call<RawPaymentRequest>("GET", `/v3/payment_requests/${encodeURIComponent(id)}`, undefined, { "api-version": "2024-11-11" }));
    },

    /** The cash balance Xendit holds for the shop, in centavos. */
    async getBalance(): Promise<number> {
      const body = await call<{ balance?: number }>("GET", "/balance?account_type=CASH");
      if (typeof body.balance !== "number" || !Number.isFinite(body.balance)) throw new XenditError("Xendit answered without a balance.");
      return toCentavos(body.balance);
    },

    /** Refunds a paid e-wallet invoice. The refund id is the idempotency key, so a resend never pays twice. */
    async createRefund(input: { refundId: string; invoiceId: string; amountInCentavos: number; reason: "CANCELLATION" | "REQUESTED_BY_CUSTOMER"; idempotencyKey?: string }): Promise<XenditRefund> {
      const body = { invoice_id: input.invoiceId, reference_id: input.refundId, amount: input.amountInCentavos / 100, currency: "PHP", reason: input.reason };
      return toMoneyBack(await call<RawMoneyBack>("POST", "/refunds", body, { "Idempotency-key": input.idempotencyKey ?? input.refundId }));
    },

    async getRefund(id: string): Promise<XenditRefund> {
      return toMoneyBack(await call<RawMoneyBack>("GET", `/refunds/${encodeURIComponent(id)}`));
    },

    /** Sends money to the Customer's GCash, Maya or bank account. The refund id is the idempotency key. */
    async createPayout(input: { refundId: string; channelCode: string; accountName: string; accountNumber: string; amountInCentavos: number; description: string; idempotencyKey?: string }): Promise<XenditPayout> {
      const body = {
        reference_id: input.refundId,
        channel_code: input.channelCode,
        channel_properties: { account_holder_name: input.accountName, account_number: input.accountNumber },
        amount: input.amountInCentavos / 100,
        currency: "PHP",
        description: input.description,
      };
      return toMoneyBack(await call<RawMoneyBack>("POST", "/v2/payouts", body, { "Idempotency-key": input.idempotencyKey ?? input.refundId }));
    },

    async getPayout(id: string): Promise<XenditPayout> {
      return toMoneyBack(await call<RawMoneyBack>("GET", `/v2/payouts/${encodeURIComponent(id)}`));
    },
  };
}

export type XenditClient = ReturnType<typeof createXenditClient>;
