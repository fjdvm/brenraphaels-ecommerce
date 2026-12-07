import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

import * as schema from "../lib/db/schema";
import { createLimiter, manilaDayWindow, minuteWindow, type Limiter } from "../lib/rate-limit/limiter";
import { createTestDatabase } from "./helpers/test-database";

let client: PGlite;
let limiter: Limiter;

beforeAll(async () => {
  client = await createTestDatabase();
  limiter = createLimiter(drizzle(client, { schema }));
});
afterAll(async () => {
  await client.close();
});

describe("the rate limiter", () => {
  test("allows up to the limit in one window, then blocks until the window ends", async () => {
    const now = new Date("2026-12-07T10:00:20Z");
    const window = minuteWindow(now);
    expect(await limiter.hit("k1", 2, window, now)).toMatchObject({ allowed: true, count: 1 });
    expect(await limiter.hit("k1", 2, window, now)).toMatchObject({ allowed: true, count: 2 });
    expect(await limiter.hit("k1", 2, window, now)).toEqual({ allowed: false, count: 3, retryAfterSec: 40 });
  });

  test("starts again in the next window", async () => {
    const later = new Date("2026-12-07T10:01:05Z");
    expect(await limiter.hit("k1", 2, minuteWindow(later), later)).toMatchObject({ allowed: true, count: 1 });
  });

  test("keeps keys apart", async () => {
    const now = new Date("2026-12-07T10:00:30Z");
    expect(await limiter.hit("k2", 1, minuteWindow(now), now)).toMatchObject({ allowed: true });
  });

  test("fails open when the database is unreachable", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = createLimiter({ execute: () => Promise.reject(new Error("down")) } as never);
    const now = new Date();
    expect(await broken.hit("k", 1, minuteWindow(now), now)).toEqual({ allowed: true, count: 0, retryAfterSec: 0 });
    error.mockRestore();
  });

  test("prunes windows that started before the cutoff", async () => {
    const pruned = await limiter.prune(new Date("2026-12-07T10:01:00Z"));
    expect(pruned).toBeGreaterThanOrEqual(2);
    const now = new Date("2026-12-07T10:01:05Z");
    expect(await limiter.hit("k1", 2, minuteWindow(now), now)).toMatchObject({ count: 2 });
  });
});

describe("windows", () => {
  test("a minute window covers the whole minute", () => {
    expect(minuteWindow(new Date("2026-12-07T10:00:59.900Z"))).toEqual({
      start: new Date("2026-12-07T10:00:00Z"), end: new Date("2026-12-07T10:01:00Z"),
    });
  });

  test("a day window runs from Manila midnight to the next", () => {
    expect(manilaDayWindow(new Date("2026-11-30T15:59:00Z")).start).toEqual(new Date("2026-11-29T16:00:00Z"));
    expect(manilaDayWindow(new Date("2026-11-30T16:00:00Z"))).toEqual({
      start: new Date("2026-11-30T16:00:00Z"), end: new Date("2026-12-01T16:00:00Z"),
    });
  });
});
