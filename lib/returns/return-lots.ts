import { and, eq, inArray } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";

import { orderReturnItems, orderReturns, stockReservations } from "../db/schema";
import { required } from "../gateway";
import { staffAttribution } from "../validators/staff";

/**
 * Lot codes on returned items, checked against IMS, and the IMS Stock Write-Off for a refunded product that cannot come
 * back (owner's decision, 2026-12-06). CREOMS calls these through the internal routes; only the storefront holds the IMS key.
 * Only the Customer enters lot codes; Staff never change them (owner's decision, 2026-12-08).
 */

export class ReturnLotError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409 | 503 = 409) { super(message); }
}

export type LotCheck = {
  orderLineId: number;
  lotCode: string | null;
  /**
   * found: in the shop Warehouse, holds this product, and its expiry matches the Customer's (or one of them is unknown);
   * expiry-mismatch: found, but IMS's expiry for the lot differs from the date the Customer read off the label
   * (owner's decision, 2026-12-11); other-product: exists but holds another; not-found; unavailable: IMS could not be asked.
   */
  result: "found" | "expiry-mismatch" | "other-product" | "not-found" | "missing" | "unavailable";
  /** IMS's expiry date for the lot (YYYY-MM-DD). */
  expiryDate?: string | null;
  /** The expiry date the Customer entered for the Return (YYYY-MM-DD); one date for the whole Return. */
  customerExpiryDate?: string | null;
  productionDate?: string | null;
  quantityRemaining?: number;
};

export type WriteOffOutcome = { orderLineId: number; state: "sent" | "failed"; number: string | null; error: string | null };

export const imsWriteOffInput = z.object({
  orderLineIds: z.array(z.number().int().positive().max(2147483647)).min(1).max(5).optional(),
  ...staffAttribution.shape,
}).strict();

export interface ImsLots {
  check(lotCode: string, productId: number): Promise<{ found: boolean; matchesProduct: boolean; expiryDate?: string | null; productionDate?: string | null; quantityRemaining?: number }>;
  writeOff(body: {
    sourceRef: string; requestedByName: string; remarks: string;
    /** A line names its lot by code, or by the shop Order line whose reserved lots IMS already knows (company loss). */
    lines: ({ productId: number; quantity: number; reason: string; orderLineId: string } & ({ lotCode: string } | { shopLine: { orderId: string; lineId: string } }))[];
  }): Promise<{ number: string }>;
}

/** IMS refused the write-off (unknown lot, another product's lot). Only the Customer enters lot codes (owner's decision, 2026-12-08). */
export class ImsRefusal extends Error {}

/** Whether the Customer's expiry date agrees with IMS's; an unknown date on either side never counts as a mismatch. */
export function expiryMatches(customer: string | null | undefined, ims: string | null | undefined): boolean {
  return !customer || !ims || customer.slice(0, 10) === ims.slice(0, 10);
}

export function imsLots(fetcher: typeof fetch = fetch): ImsLots {
  const base = () => required("IMS_URL").replace(/\/$/, "");
  const headers = () => ({ Authorization: `Bearer ${required("IMS_SHOP_API_KEY")}`, "Content-Type": "application/json" });
  return {
    async check(lotCode, productId) {
      const query = new URLSearchParams({ code: lotCode, productId: String(productId) });
      const response = await fetcher(`${base()}/api/shop/lots?${query}`, { cache: "no-store", headers: headers(), signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error(`IMS lot check failed: ${response.status}`);
      return response.json();
    },
    async writeOff(body) {
      const response = await fetcher(`${base()}/api/shop/write-offs`, {
        method: "POST", cache: "no-store", headers: headers(), body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 409 || response.status === 400) throw new ImsRefusal(result.message ?? "IMS refused the write-off.");
      if (!response.ok || typeof result.number !== "string") throw new Error(`IMS write-off failed: ${response.status}`);
      return { number: result.number };
    },
  };
}

export function createReturnLots<T extends PgQueryResultHKT, S extends Record<string, unknown>>(db: PgDatabase<T, S>, ims: ImsLots = imsLots()) {
  async function load(returnId: number) {
    const [ret] = await db.select().from(orderReturns).where(eq(orderReturns.id, returnId));
    if (!ret) throw new ReturnLotError("Return was not found.", 404);
    const items = await db.select().from(orderReturnItems).where(eq(orderReturnItems.returnId, returnId));
    const [reservation] = await db.select({ lines: stockReservations.lines }).from(stockReservations).where(eq(stockReservations.orderId, ret.orderId));
    // The IMS product id of each Order line, from the reservation the sale made (the storefront's own lines carry no Size).
    const products = new Map((reservation?.lines ?? []).filter(line => line.orderLineId !== undefined).map(line => [line.orderLineId!, line.productId]));
    return { ret, items, products };
  }

  return {
    /** Whether each item's lot code exists in IMS and holds that product. Read-only; asked on demand, never cached. */
    async check(returnId: number): Promise<LotCheck[]> {
      const { ret, items, products } = await load(returnId);
      const customerExpiryDate = ret.expiryDate ?? null;
      return Promise.all(items.map(async (item): Promise<LotCheck> => {
        const base = { orderLineId: item.orderLineId, lotCode: item.lotCode, customerExpiryDate };
        const productId = products.get(item.orderLineId);
        if (!item.lotCode) return { ...base, result: "missing" };
        if (!productId) return { ...base, result: "unavailable" };
        try {
          const found = await ims.check(item.lotCode, productId);
          if (!found.found) return { ...base, result: "not-found" };
          const expiryDate = found.expiryDate ? found.expiryDate.slice(0, 10) : null;
          const result = !found.matchesProduct ? "other-product" : expiryMatches(customerExpiryDate, expiryDate) ? "found" : "expiry-mismatch";
          return { ...base, result,
            expiryDate, productionDate: found.productionDate ?? null, quantityRemaining: found.quantityRemaining };
        } catch { return { ...base, result: "unavailable" }; }
      }));
    },

    /**
     * Opens one IMS Stock Write-Off for the given items (default: every item not yet sent). Repeating is safe: IMS returns the
     * same write-off for the same items. A refusal (unknown lot, another product's lot) is saved on the items so CREOMS can
     * show it and a Manager can retry; it never undoes the refund.
     */
    async writeOff(returnId: number, raw: unknown): Promise<WriteOffOutcome[]> {
      const input = imsWriteOffInput.parse(raw);
      const { ret, items, products } = await load(returnId);
      const chosen = input.orderLineIds
        ? items.filter(item => input.orderLineIds!.includes(item.orderLineId))
        : items.filter(item => item.imsWriteOffState !== "sent");
      if (input.orderLineIds && chosen.length !== input.orderLineIds.length) throw new ReturnLotError("That item is not on this Return.", 400);
      if (!chosen.length) return items.map(item => ({ orderLineId: item.orderLineId, state: "sent", number: item.imsWriteOffNumber, error: null }));
      if (!["refunded", "goods received", "approved"].includes(ret.status)) throw new ReturnLotError(`A ${ret.status} Return cannot be written off.`);
      const lineIds = chosen.map(item => item.orderLineId).sort((a, b) => a - b);
      const save = async (state: "pending" | "sent" | "failed", number: string | null, error: string | null) => {
        await db.update(orderReturnItems).set({ imsWriteOffState: state, imsWriteOffNumber: number, imsWriteOffError: error })
          .where(and(eq(orderReturnItems.returnId, returnId), inArray(orderReturnItems.orderLineId, lineIds)));
        return chosen.map(item => ({ orderLineId: item.orderLineId, state: state === "pending" ? "failed" as const : state, number, error }));
      };
      const missing = chosen.find(item => !item.lotCode);
      if (missing) return save("failed", null, `${missing.productName} has no lot code, so IMS cannot write it off. Record the loss in IMS by hand.`);
      const unmapped = chosen.find(item => !products.get(item.orderLineId));
      if (unmapped) return save("failed", null, `${unmapped.productName} cannot be matched to an IMS product.`);
      await save("pending", null, null);
      try {
        const { number } = await ims.writeOff({
          sourceRef: `creoms-return:${returnId}:${lineIds.join("-")}`,
          requestedByName: input.staffName,
          remarks: `Customer Return RMA-${returnId} (Order #${ret.orderId}), ${ret.reason}; approved in CREOMS by ${input.staffName}.`.slice(0, 500),
          lines: chosen.map(item => ({
            productId: products.get(item.orderLineId)!, lotCode: item.lotCode!, quantity: item.quantity,
            reason: ret.reason, orderLineId: String(item.orderLineId),
          })),
        });
        return save("sent", number, null);
      } catch (error) {
        return save("failed", null, error instanceof ImsRefusal ? error.message : "IMS could not be reached. Retry the write-off.");
      }
    },
  };
}
