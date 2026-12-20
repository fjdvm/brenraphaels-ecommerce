/**
 * An Applicant may only apply to a role near where they live (QA, final defense): their Location ("City, Province") must be
 * within MAX_APPLY_DISTANCE_KM of the Job Posting's location. Both places are geocoded with OpenRouteService (the same key
 * the Track Order map uses), and each answer is kept in memory. The rule never blocks by accident: with no `ORS_API_KEY`, when
 * OpenRouteService cannot be reached, or when a place cannot be found, the Application is allowed.
 */
export const MAX_APPLY_DISTANCE_KM = 50;

export type Coordinates = { lat: number; lng: number };
type Fetcher = typeof fetch;

const GEOCODE_URL = "https://api.heigit.org/openrouteservice/geocode/search";
const CACHE_LIMIT = 500;
const cache = new Map<string, Coordinates | null>();

/** Great-circle distance in kilometres. */
export function distanceKm(a: Coordinates, b: Coordinates) {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = radians(b.lat - a.lat);
  const dLng = radians(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

async function geocodeOnce(text: string, key: string, fetcher: Fetcher): Promise<Coordinates | null> {
  const cacheKey = text.trim().toLowerCase();
  if (cache.has(cacheKey)) return cache.get(cacheKey) ?? null;
  try {
    const url = `${GEOCODE_URL}?text=${encodeURIComponent(text)}&boundary.country=PH&size=1`;
    const response = await fetcher(url, { headers: { Authorization: key, Accept: "application/json" }, signal: AbortSignal.timeout(3_000), cache: "no-store" });
    if (!response.ok) throw new Error(`OpenRouteService answered ${response.status}`);
    const data = (await response.json()) as { features?: { geometry?: { coordinates?: [number, number] } }[] };
    const coordinates = data.features?.[0]?.geometry?.coordinates;
    const found = coordinates && Number.isFinite(coordinates[0]) && Number.isFinite(coordinates[1]) ? { lat: coordinates[1], lng: coordinates[0] } : null;
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
    cache.set(cacheKey, found);
    return found;
  } catch (error) {
    console.error("A place could not be geocoded; the distance rule is skipped", error instanceof Error ? error.message : error);
    return null;
  }
}

/** A Job Posting's location is a workplace name ("Ayala Malls Arca South Bazaar", "Commissary, Cainta"): try the whole name, then each comma part from the end. */
export async function geocodePlace(place: string, dependencies: { key?: string | undefined; fetcher?: Fetcher } = {}): Promise<Coordinates | null> {
  const key = dependencies.key ?? process.env.ORS_API_KEY;
  if (!key) return null;
  const fetcher = dependencies.fetcher ?? fetch;
  const parts = place.split(",").map((part) => part.trim()).filter(Boolean);
  for (const candidate of [place.trim(), ...parts.slice().reverse()]) {
    const found = candidate ? await geocodeOnce(candidate, key, fetcher) : null;
    if (found) return found;
  }
  return null;
}

export function tooFarMessage(applicantLocation: string, jobLocation: string, kilometres: number) {
  return `Your location (${applicantLocation}) is about ${Math.round(kilometres)} km from ${jobLocation}. You can only apply to roles within ${MAX_APPLY_DISTANCE_KM} km of where you live.`;
}

/** The reason an Applicant living at `applicantLocation` cannot apply to a role at `jobLocation`, or null when they can (or when it cannot be told). */
export async function applyDistanceError(applicantLocation: string | null | undefined, jobLocation: string, dependencies: { key?: string | undefined; fetcher?: Fetcher } = {}): Promise<string | null> {
  if (!applicantLocation?.trim() || !jobLocation.trim()) return null;
  const [from, to] = await Promise.all([geocodePlace(applicantLocation, dependencies), geocodePlace(jobLocation, dependencies)]);
  if (!from || !to) return null;
  const kilometres = distanceKm(from, to);
  return kilometres > MAX_APPLY_DISTANCE_KM ? tooFarMessage(applicantLocation, jobLocation, kilometres) : null;
}

/** For tests: forget every kept place. */
export function clearGeocodeCache() {
  cache.clear();
}
