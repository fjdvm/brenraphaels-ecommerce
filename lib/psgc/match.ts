import { findByName, normalizePlaceName, normalizeRegionName, type PlaceParts } from "../address/place-name";
import cities from "./data/cities.json";
import provinces from "./data/provinces.json";
import { listBarangays, listRegions, NO_PROVINCE } from "./index";

/** The PSGC codes a spot matches, as deep as the names allow: a level that could not be matched leaves those below it out. */
export interface PsgcMatch {
  regionCode?: string;
  provinceCode?: string;
  cityCode?: string;
  barangayCode?: string;
}

type CityRow = [code: string, name: string, region: string, province: string];
type ProvinceRow = [code: string, name: string, region: string];

/** Matches map names to the checkout's PSGC Region, Province, City and Barangay. */
export async function matchPsgc(parts: PlaceParts): Promise<PsgcMatch> {
  const region = parts.region
    ? listRegions().find((r) => normalizeRegionName(r.name) === normalizeRegionName(parts.region!))
    : undefined;
  const provinceRows = (provinces as ProvinceRow[]).filter((p) => !region || p[2] === region.code);
  const province = findByName(provinceRows, (p) => p[1], [parts.province]);

  // A City is looked for within what is known above it; its own Region and Province then fill any gap.
  const cityRows = (cities as CityRow[]).filter((c) =>
    (!region || c[2] === region.code) && (!province || c[3] === province[0]));
  const city = findByName(cityRows, (c) => c[1], [parts.city, ...parts.places]);
  if (!city) {
    return { regionCode: region?.code ?? province?.[2], provinceCode: province?.[0] };
  }

  const [cityCode, , regionCode, provinceCode] = city;
  const barangays = await listBarangays(regionCode, cityCode);
  const cityName = normalizePlaceName(city[1]);
  const barangay = findByName(barangays, (b) => b.name, parts.places.filter((place) => normalizePlaceName(place) !== cityName));
  return { regionCode, provinceCode: provinceCode || NO_PROVINCE, cityCode, barangayCode: barangay?.code };
}
