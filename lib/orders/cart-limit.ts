import { sql } from "drizzle-orm";

import { getDatabase } from "@/lib/db";
import { DEFAULT_CART_LINE_QUANTITY_LIMIT, MAX_CART_LINE_QUANTITY_LIMIT } from "./quantity";

type Reader = { execute: (query: ReturnType<typeof sql>) => PromiseLike<unknown> };

/**
 * The most of one item a Customer can put in their Cart: the Cart limit a Manager saved in CREOMS
 * (`crms.delivery_settings.cart_line_quantity_limit`), read fresh each time; 10 when it is unset, invalid or unreadable.
 * Never call it inside a transaction: a failed read there would abort it.
 */
export async function loadCartLineQuantityLimit(reader?: Reader): Promise<number> {
  try {
    const result = await (reader ?? getDatabase()).execute(sql`select cart_line_quantity_limit::text as value from crms.delivery_settings where singleton`);
    const rows = (Array.isArray(result) ? result : (result as { rows?: { value: string | null }[] }).rows ?? []) as { value: string | null }[];
    const value = rows[0]?.value == null ? NaN : Number(rows[0].value);
    return Number.isInteger(value) && value >= 1 && value <= MAX_CART_LINE_QUANTITY_LIMIT ? value : DEFAULT_CART_LINE_QUANTITY_LIMIT;
  } catch {
    return DEFAULT_CART_LINE_QUANTITY_LIMIT;
  }
}
