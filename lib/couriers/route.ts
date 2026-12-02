/**
 * The road route a delivery follows, drawn on the Track Order page and on CREOMS's Delivery map (owner's decision,
 * 2026-12-01, fjdvm/epic-crms#842). OpenRouteService's driving directions follow the roads; when it cannot be reached, or
 * `ORS_API_KEY` is not set, the route falls back to straight lines between the points, marked approximate.
 *
 * It is read only when a person opens the page or presses Refresh (never on a timer, ADR-0005), and each answer is kept
 * in memory per set of points rounded to about 50 m, so a rider who has not moved costs no new request and the free
 * plan's daily limit is never close. The key lives only on the storefront's Container App; CREOMS gets the route
 * through the storefront's internal API.
 */
export type RoutePoint = { lat: number; lng: number };
export type RoadRoute = {
  /** [lat, lng] pairs, ready for Leaflet. */
  line: [number, number][];
  distanceMeters: number | null;
  durationSeconds: number | null;
  /** True when the line is straight segments, not roads. */
  approximate: boolean;
};

// HeiGIT moved openrouteservice from api.openrouteservice.org (gone since 2026-11-24, answers 410) to api.heigit.org.
const ORS_URL = "https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson";
const CACHE_LIMIT = 500;
const CACHE_HOURS = 6;
/** 1/2000 of a degree is about 55 m in the Philippines. */
const round = (value: number) => Math.round(value * 2000) / 2000;

const cache = new Map<string, { route: RoadRoute; at: number }>();

export function straightRoute(points: RoutePoint[]): RoadRoute {
  return { line: points.map((point) => [point.lat, point.lng]), distanceMeters: null, durationSeconds: null, approximate: true };
}

const valid = (point: RoutePoint) => Number.isFinite(point.lat) && Number.isFinite(point.lng) && Math.abs(point.lat) <= 90 && Math.abs(point.lng) <= 180;

export async function roadRoute(
  points: RoutePoint[],
  dependencies: { fetcher?: typeof fetch; key?: string | undefined; now?: () => number } = {},
): Promise<RoadRoute | null> {
  const usable = points.filter(valid);
  if (usable.length < 2) return null;
  const key = dependencies.key ?? process.env.ORS_API_KEY;
  if (!key) return straightRoute(usable);
  const now = (dependencies.now ?? Date.now)();
  const cacheKey = usable.map((point) => `${round(point.lat)},${round(point.lng)}`).join(";");
  const cached = cache.get(cacheKey);
  if (cached && now - cached.at < CACHE_HOURS * 3_600_000) return cached.route;
  try {
    const response = await (dependencies.fetcher ?? fetch)(ORS_URL, {
      method: "POST",
      headers: { Authorization: key, "Content-Type": "application/json", Accept: "application/geo+json" },
      body: JSON.stringify({ coordinates: usable.map((point) => [point.lng, point.lat]) }),
      signal: AbortSignal.timeout(3_000),
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`OpenRouteService answered ${response.status}`);
    const data = (await response.json()) as {
      features?: { geometry?: { coordinates?: [number, number][] }; properties?: { summary?: { distance?: number; duration?: number } } }[];
    };
    const feature = data.features?.[0];
    const coordinates = feature?.geometry?.coordinates ?? [];
    if (coordinates.length < 2) throw new Error("OpenRouteService returned no route");
    const route: RoadRoute = {
      line: coordinates.map(([lng, lat]) => [lat, lng]),
      distanceMeters: feature?.properties?.summary?.distance ?? null,
      durationSeconds: feature?.properties?.summary?.duration ?? null,
      approximate: false,
    };
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
    cache.set(cacheKey, { route, at: now });
    return route;
  } catch (error) {
    console.error("The road route could not be read; showing straight lines", error instanceof Error ? error.message : error);
    return straightRoute(usable);
  }
}

/** For tests: forget every kept route. */
export function clearRouteCache() {
  cache.clear();
}

/**
 * Which points the route joins: the shop to the drop-off until a rider is on the way; then from the rider's last position,
 * through the pickup while they are still heading there, to the drop-off. Nothing once delivered or cancelled.
 */
export function routePoints(status: string, stops: { lat: number | null; lng: number | null }[], rider: RoutePoint | null): RoutePoint[] {
  const pickup = stops[0]?.lat != null && stops[0]?.lng != null ? { lat: stops[0].lat, lng: stops[0].lng } : null;
  const last = stops.at(-1);
  const dropOff = last?.lat != null && last?.lng != null ? { lat: last.lat, lng: last.lng } : null;
  if (!dropOff || ["COMPLETED", "CANCELED", "CANCELLED", "REJECTED", "EXPIRED"].includes(status)) return pickup && dropOff ? [pickup, dropOff] : [];
  if (rider && status === "PICKED_UP") return [rider, dropOff];
  if (rider && status === "ON_GOING" && pickup) return [rider, pickup, dropOff];
  return pickup ? [pickup, dropOff] : [];
}
