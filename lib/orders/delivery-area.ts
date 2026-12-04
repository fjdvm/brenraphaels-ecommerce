import type { PsgcOption } from "../psgc";

/** The shop delivers only within Metro Manila (NCR) and Rizal. */
export const OUTSIDE_DELIVERY_AREA_MESSAGE = "We deliver only within Metro Manila (NCR) and Rizal. Choose an Address there.";

const NCR_REGION_CODE = "130000000";
const CALABARZON_REGION_CODE = "040000000";
const RIZAL_PROVINCE_CODE = "045800000";

/**
 * Whether an Address is inside the delivery area. Addresses picked from the PSGC lists store Region "NCR" with no
 * Province; Addresses from the profile form store "Metro Manila" as the Province and may have no Region.
 */
export function isInDeliveryArea(address: { region?: string | null; province: string }): boolean {
  const province = address.province.trim().toLowerCase();
  return address.region?.trim().toUpperCase() === "NCR" || province === "metro manila" || province === "rizal";
}

/** Whether PSGC choices (as matched from the Customer's location) are inside the delivery area. */
export function isPsgcInDeliveryArea({ regionCode, provinceCode }: { regionCode?: string; provinceCode?: string }): boolean {
  return regionCode === NCR_REGION_CODE || (regionCode === CALABARZON_REGION_CODE && provinceCode === RIZAL_PROVINCE_CODE);
}

/** Narrows the PSGC Region and Province lists to the delivery area: NCR, and Rizal in CALABARZON. */
export function deliveryAreaOptions(query: { level: string; region?: string }, options: PsgcOption[]): PsgcOption[] {
  if (query.level === "region") return options.filter((o) => o.code === NCR_REGION_CODE || o.code === CALABARZON_REGION_CODE);
  if (query.level === "province" && query.region === CALABARZON_REGION_CODE) return options.filter((o) => o.code === RIZAL_PROVINCE_CODE);
  return options;
}
