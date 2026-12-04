import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { mintCreomsCredential } from "../lib/orders/creoms-credential";

const { orderRoute } = vi.hoisted(() => ({ orderRoute: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDatabase: vi.fn() }));
vi.mock("@/lib/orders/delivery-route", () => ({ orderDeliveryRoute: orderRoute }));

describe("GET /api/internal/orders/[id]/route", () => {
  let get: (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;
  beforeAll(async () => { ({ GET: get } = await import("../app/api/internal/orders/[id]/route/route")); });
  beforeEach(() => { process.env.CREOMS_SERVICE_SECRET = "k".repeat(40); orderRoute.mockReset(); });

  const request = (credential: string | null = mintCreomsCredential()) => new Request("https://shop.example.test/api/internal/orders/12/route", {
    headers: credential ? { Authorization: `Bearer ${credential}` } : {},
  });
  const context = (id = "12") => ({ params: Promise.resolve({ id }) });

  test("answers the route, never cached", async () => {
    orderRoute.mockResolvedValueOnce({ route: { line: [[1, 2], [3, 4]], distanceMeters: 1, durationSeconds: 2, approximate: false } });
    const response = await get(request(), context());
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect((await response.json()).route.approximate).toBe(false);
    expect(orderRoute).toHaveBeenCalledWith(undefined, 12);
  });

  test("refuses a missing credential and a bad id before reading anything", async () => {
    expect((await get(request(null), context())).status).toBe(401);
    expect((await get(request(), context("abc"))).status).toBe(400);
    expect(orderRoute).not.toHaveBeenCalled();
  });

  test("404 for an unknown Order, 503 when the read fails", async () => {
    orderRoute.mockResolvedValueOnce(undefined);
    expect((await get(request(), context())).status).toBe(404);
    orderRoute.mockRejectedValueOnce(new Error("db down"));
    expect((await get(request(), context())).status).toBe(503);
  });
});
