import { afterEach, describe, expect, test, vi } from "vitest";

import { clearRouteCache, roadRoute, routePoints } from "../lib/couriers/route";

afterEach(() => { clearRouteCache(); vi.restoreAllMocks(); });

const shop = { lat: 14.5664, lng: 121.1667 };
const home = { lat: 14.6, lng: 121.1 };
const answer = () => Response.json({ features: [{ geometry: { coordinates: [[121.1667, 14.5664], [121.13, 14.58], [121.1, 14.6]] }, properties: { summary: { distance: 7300, duration: 1100 } } }] });

describe("the road route (#842)", () => {
  test("follows the roads from OpenRouteService, as [lat, lng] for the map, with the key in the header", async () => {
    const fetcher = vi.fn(async () => answer());
    const route = await roadRoute([shop, home], { fetcher, key: "ors-key" });
    expect(route).toEqual({ line: [[14.5664, 121.1667], [14.58, 121.13], [14.6, 121.1]], distanceMeters: 7300, durationSeconds: 1100, approximate: false });
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson");
    expect((init.headers as Record<string, string>).Authorization).toBe("ors-key");
    expect(JSON.parse(String(init.body))).toEqual({ coordinates: [[121.1667, 14.5664], [121.1, 14.6]] });
  });

  test("a rider who has not moved costs no new request", async () => {
    const fetcher = vi.fn(async () => answer());
    await roadRoute([shop, home], { fetcher, key: "k" });
    await roadRoute([{ lat: shop.lat + 0.0001, lng: shop.lng }, home], { fetcher, key: "k" });
    expect(fetcher).toHaveBeenCalledTimes(1);
    await roadRoute([{ lat: shop.lat + 0.01, lng: shop.lng }, home], { fetcher, key: "k" });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  test("falls back to approximate straight lines when the service fails or there is no key", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await roadRoute([shop, home], { fetcher: async () => new Response("", { status: 503 }), key: "k" }))
      .toEqual({ line: [[shop.lat, shop.lng], [home.lat, home.lng]], distanceMeters: null, durationSeconds: null, approximate: true });
    expect((await roadRoute([shop, home], { key: "" }))?.approximate).toBe(true);
    expect(await roadRoute([shop], { key: "k" })).toBeNull();
  });

  test("joins the rider, through the pickup while heading there, to the drop-off", () => {
    const stops = [{ ...shop }, { ...home }];
    const rider = { lat: 14.57, lng: 121.15 };
    expect(routePoints("ASSIGNING_DRIVER", stops, null)).toEqual([shop, home]);
    expect(routePoints("ON_GOING", stops, rider)).toEqual([rider, shop, home]);
    expect(routePoints("PICKED_UP", stops, rider)).toEqual([rider, home]);
    expect(routePoints("COMPLETED", stops, rider)).toEqual([shop, home]);
    expect(routePoints("PICKED_UP", [{ lat: null, lng: null }], rider)).toEqual([]);
  });
});
