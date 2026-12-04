import type { LocationMatch } from "./locations";
import type { PsgcMatch } from "../psgc/match";

/** What the address match endpoint returns for the Customer's location. */
export interface LocatedAddress {
  psgc: PsgcMatch;
  profile: Omit<LocationMatch, "postalCode">;
  street?: string;
  postalCode?: string;
}

export class LocateError extends Error {
  constructor(readonly reason: "unsupported" | "denied" | "not-found") {
    super(reason);
    this.name = "LocateError";
  }
}

/** The browser's position; asks the Customer's permission the first time. */
export function currentPosition(): Promise<{ lat: number; lng: number }> {
  if (typeof navigator === "undefined" || !navigator.geolocation) return Promise.reject(new LocateError("unsupported"));
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: coords.latitude, lng: coords.longitude }),
      (error) => reject(new LocateError(error.code === error.PERMISSION_DENIED ? "denied" : "not-found")),
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  });
}

type NominatimAddress = Partial<Record<
  "house_number" | "road" | "neighbourhood" | "hamlet" | "village" | "quarter" | "suburb" | "city_district" | "residential"
  | "city" | "town" | "municipality" | "county" | "province" | "state_district" | "state" | "region" | "postcode" | "country_code",
  string
>>;

/** The query the match endpoint reads, from one OpenStreetMap reverse lookup of the spot. */
export function matchQuery(address: NominatimAddress): URLSearchParams {
  const q = new URLSearchParams();
  const set = (key: string, value?: string) => { if (value) q.set(key, value); };
  set("region", address.region ?? address.state);
  // Outside Metro Manila the map names the Province as the "state" under a "region" (Rizal under Calabarzon).
  const stateIsProvince = address.region !== undefined && address.state !== undefined && address.state !== address.region;
  set("province", address.province ?? (stateIsProvince ? address.state : undefined) ?? address.county ?? address.state_district);
  set("city", address.city ?? address.town ?? address.municipality);
  // Smallest first: the Barangay is usually the neighbourhood, village, quarter or suburb.
  for (const place of [address.neighbourhood, address.village, address.quarter, address.suburb, address.hamlet, address.residential, address.city_district]) {
    if (place) q.append("place", place);
  }
  set("street", [address.house_number, address.road].filter(Boolean).join(" "));
  set("postcode", address.postcode);
  return q;
}

/**
 * Where the Customer is, as address picker choices: their position, one OpenStreetMap lookup, then the app matching the names
 * to its lists. Runs once per click, never on its own.
 */
export async function locateAddress(fetcher: typeof fetch = fetch): Promise<LocatedAddress> {
  const { lat, lng } = await currentPosition();
  const reverse = await fetcher(
    `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=18&lat=${lat}&lon=${lng}`,
    { headers: { Accept: "application/json" } },
  );
  if (!reverse.ok) throw new LocateError("not-found");
  const found = (await reverse.json()) as { address?: NominatimAddress };
  if (!found.address || found.address.country_code !== "ph") throw new LocateError("not-found");
  const matched = await fetcher(`/api/address/match?${matchQuery(found.address)}`);
  if (!matched.ok) throw new LocateError("not-found");
  return (await matched.json()) as LocatedAddress;
}
