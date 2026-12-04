import { describe, expect, test } from "vitest";

import { GET } from "@/app/api/address/match/route";
import { matchQuery } from "@/lib/address/locate";

// Real OpenStreetMap reverse lookups (addressdetails=1), trimmed to the parts the app reads.
const batasan = { road: "Commonwealth Avenue", quarter: "Batasan Hills", city_district: "2nd District", city: "Quezon City", state_district: "Eastern Manila District", region: "Metro Manila", postcode: "1126", country_code: "ph" };
const cainta = { road: "Bowling Lane Street", neighbourhood: "New St. Francis Village", quarter: "San Juan", town: "Cainta", state: "Rizal", region: "Calabarzon", postcode: "1900", country_code: "ph" };
const quiapo = { house_number: "718", road: "P. Paterno Street", neighbourhood: "Barangay 383", quarter: "Barangay 307", suburb: "Quiapo", city_district: "Third District", city: "Manila", state_district: "Capital District", region: "Metro Manila", postcode: "1001", country_code: "ph" };

const match = async (address: Parameters<typeof matchQuery>[0]) =>
  (await GET(new Request(`http://localhost/api/address/match?${matchQuery(address)}`))).json();

describe("GET /api/address/match", () => {
  test("Quezon City: Region NCR with no Province, the City, Barangay, Street and Postal code", async () => {
    const found = await match(batasan);
    expect(found.psgc).toMatchObject({ regionCode: "130000000", provinceCode: "none", cityCode: "137404000", barangayCode: expect.any(String) });
    expect(found.profile).toEqual({ province: "Metro Manila", city: "Quezon City", barangay: "Batasan Hills" });
    expect(found.street).toBe("Commonwealth Avenue");
    expect(found.postalCode).toBe("1126");
  });

  test("Cainta: the Province comes from the map's state under Calabarzon", async () => {
    const found = await match(cainta);
    expect(found.psgc).toMatchObject({ regionCode: "040000000", provinceCode: "045800000", cityCode: "045805000", barangayCode: expect.any(String) });
    expect(found.profile).toEqual({ province: "Rizal", city: "Cainta", barangay: "San Juan" });
  });

  test("Manila: numbered barangays and districts still give the City", async () => {
    const found = await match(quiapo);
    expect(found.psgc.regionCode).toBe("130000000");
    expect(found.psgc.cityCode).toBeDefined();
    expect(found.profile.province).toBe("Metro Manila");
    expect(found.street).toBe("718 P. Paterno Street");
  });
});
