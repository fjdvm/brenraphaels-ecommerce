import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { getDatabase } from "../db";
import { apiRateLimits } from "../db/schema";

/** A fixed counting window. Every request in it adds one to its key's count. */
export type Window = { start: Date; end: Date };
export type HitResult = { allowed: boolean; count: number; retryAfterSec: number };

export type Limiter = {
  /** Counts one request for `key` in `window`; allowed while the count stays at or under `limit`. Never throws. */
  hit(key: string, limit: number, window: Window, now?: Date): Promise<HitResult>;
  /** Deletes windows that started before `startedBefore`; returns how many. Pass a cutoff older than the longest window. */
  prune(startedBefore: Date): Promise<number>;
};

const MINUTE_MS = 60_000;
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Rows older than this are never read again: the longest window is one day. */
export const RATE_LIMIT_RETENTION_MS = 2 * DAY_MS;

export function minuteWindow(now: Date): Window {
  const start = Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS;
  return { start: new Date(start), end: new Date(start + MINUTE_MS) };
}

/** The shop's day (Manila, UTC+8, no daylight saving) that contains `now`. */
export function manilaDayWindow(now: Date): Window {
  const start = Math.floor((now.getTime() + MANILA_OFFSET_MS) / DAY_MS) * DAY_MS - MANILA_OFFSET_MS;
  return { start: new Date(start), end: new Date(start + DAY_MS) };
}

/**
 * Counts requests in Postgres so every app replica shares the count. One upsert per hit, so parallel requests can't
 * pass the limit. A database fault lets the request through: the limiter must never take the shop down.
 */
export function createLimiter<R extends PgQueryResultHKT, S extends Record<string, unknown>>(db: PgDatabase<R, S>): Limiter {
  return {
    async hit(key, limit, window, now = new Date()) {
      try {
        const result = await db.execute(sql`
          insert into ${apiRateLimits} (key, window_start, count) values (${key}, ${window.start.toISOString()}, 1)
          on conflict (key, window_start) do update set count = ${apiRateLimits}.count + 1
          returning count`);
        const rows = (Array.isArray(result) ? result : (result as { rows: unknown[] }).rows) as { count: number | string }[];
        const count = Number(rows[0].count);
        if (count <= limit) return { allowed: true, count, retryAfterSec: 0 };
        return { allowed: false, count, retryAfterSec: Math.max(1, Math.ceil((window.end.getTime() - now.getTime()) / 1000)) };
      } catch (error) {
        console.error("Rate limiter unavailable; allowing the request", error);
        return { allowed: true, count: 0, retryAfterSec: 0 };
      }
    },
    async prune(startedBefore) {
      const result = await db.execute(sql`delete from ${apiRateLimits} where window_start < ${startedBefore.toISOString()} returning 1`);
      return (Array.isArray(result) ? result : (result as { rows: unknown[] }).rows).length;
    },
  };
}

let shared: Limiter | undefined;

/** The app's limiter, on the shared database connection. */
export function getLimiter(): Limiter {
  shared ??= createLimiter(getDatabase());
  return shared;
}
