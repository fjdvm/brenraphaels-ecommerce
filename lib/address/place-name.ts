/**
 * What a map lookup says about a spot, reduced to the parts an Address needs. `places` are the smaller names around it
 * (district, suburb, village, neighbourhood), any of which may be the Barangay.
 */
export interface PlaceParts {
  region?: string;
  province?: string;
  city?: string;
  places: string[];
}

const NOISE = /\b(city of|municipality of|province of|barangay|brgy|city|poblacion of)\b/g;

/**
 * One spelling for a place name, so "City of Antipolo", "Antipolo City" and "antipolo" compare equal, as do
 * "Las Piñas" and "Las Pinas", or "Barangay 659-A" and "659-A".
 */
export function normalizePlaceName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/,\s*manila$/, "")
    .replace(/[.]/g, "")
    .replace(NOISE, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Region names the map uses that the PSGC list spells another way. */
const REGION_ALIASES: Record<string, string> = {
  "metro manila": "ncr",
  "national capital region": "ncr",
  "cordillera administrative region": "car",
  "bangsamoro": "barmm",
  "bangsamoro autonomous region in muslim mindanao": "barmm",
  "mimaropa": "mimaropa region",
  "ilocos": "ilocos region",
  "bicol": "bicol region",
  "davao": "davao region",
};

export function normalizeRegionName(name: string): string {
  const plain = normalizePlaceName(name);
  return REGION_ALIASES[plain] ?? plain;
}

/** The first entry whose name matches one of the wanted names, trying the wanted names in order. */
export function findByName<T>(entries: readonly T[], nameOf: (entry: T) => string, wanted: (string | undefined)[]): T | undefined {
  const byName = new Map<string, T[]>();
  for (const entry of entries) {
    const key = normalizePlaceName(nameOf(entry));
    byName.set(key, [...(byName.get(key) ?? []), entry]);
  }
  for (const name of wanted) {
    if (!name) continue;
    const found = byName.get(normalizePlaceName(name));
    if (found?.length === 1) return found[0];
  }
  return undefined;
}
