/**
 * A Cart line is capped so one accidental tap cannot create an impractical Order. A Manager sets the cap in CREOMS
 * (Settings › Orders › Cart limit, `crms.delivery_settings.cart_line_quantity_limit`, read by `loadCartLineQuantityLimit`);
 * this is the cap when the setting cannot be read. Safe for the browser.
 */
export const DEFAULT_CART_LINE_QUANTITY_LIMIT = 10;
/** The most CREOMS lets a Manager set (the column's check). */
export const MAX_CART_LINE_QUANTITY_LIMIT = 99;

/** Why checkout refuses a line above the cap, in plain words. */
export const overLimitReason = (limit: number) => `At most ${limit} of each item. Lower the quantity to check out.`;
