import { matchLocation } from "@/lib/address/locations";
import type { PlaceParts } from "@/lib/address/place-name";
import { addressFields } from "@/lib/customer/address-fields";
import { matchPsgc } from "@/lib/psgc/match";
import { optionalTextField } from "@/lib/validators/fields";

export const runtime = "nodejs";

// Map names are only compared, never saved, so a name with unusual characters is simply not used.
const placeName = optionalTextField({ max: 100, pattern: /^[\p{L}\p{M}\p{N}\s,.#\-/'()]+$/u, patternMessage: "Not a place name" });
const MAX_PLACES = 6;

function readName(value: string | null): string | undefined {
  const parsed = placeName.safeParse(value);
  return parsed.success && parsed.data !== "" ? parsed.data : undefined;
}

/**
 * Turns the names a map lookup gave for the Customer's location into the address pickers' choices: PSGC codes for checkout,
 * names for the profile form, plus the Street and Postal code when they are valid as typed.
 */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const parts: PlaceParts = {
    region: readName(q.get("region")),
    province: readName(q.get("province")),
    city: readName(q.get("city")),
    places: q.getAll("place").slice(0, MAX_PLACES).map(readName).filter((name): name is string => name !== undefined),
  };
  const street = addressFields.street.safeParse(q.get("street") ?? "");
  const postcode = addressFields.postalCode.safeParse(q.get("postcode") ?? "");
  const [psgc, profile] = await Promise.all([matchPsgc(parts), Promise.resolve(matchLocation(parts))]);
  const postalCode = postcode.success ? postcode.data : profile.postalCode;
  return Response.json({
    psgc,
    profile: { province: profile.province, city: profile.city, barangay: profile.barangay },
    street: street.success ? street.data : undefined,
    postalCode,
  });
}
