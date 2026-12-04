import { describe, expect, test } from "vitest";

import { matchLocation } from "@/lib/address/locations";
import { normalizePlaceName } from "@/lib/address/place-name";
import { matchPsgc } from "@/lib/psgc/match";

// Shapes as OpenStreetMap's reverse lookup returns them for real spots.
const commonwealth = { region: "Metro Manila", city: "Quezon City", places: ["Commonwealth"] };
const cainta = { region: "Calabarzon", province: "Rizal", city: "Cainta", places: ["San Juan"] };
const antipolo = { region: "Calabarzon", province: "Rizal", city: "Antipolo", places: ["Dalig"] };
const cebu = { region: "Central Visayas", province: "Cebu", city: "Cebu City", places: ["Lahug"] };

describe("place names", () => {
  test("spell City of X, X City, accents and Barangay prefixes the same way", () => {
    expect(normalizePlaceName("City of Antipolo")).toBe(normalizePlaceName("Antipolo City"));
    expect(normalizePlaceName("City of Las Piñas")).toBe("las pinas");
    expect(normalizePlaceName("Barangay 659-A")).toBe(normalizePlaceName("659-A"));
  });
});

describe("matching a spot to the checkout's PSGC lists", () => {
  test("a Metro Manila city has no Province", async () => {
    expect(await matchPsgc(commonwealth)).toEqual({ regionCode: "130000000", provinceCode: "none", cityCode: "137404000", barangayCode: expect.stringMatching(/^137404/) });
  });

  test("a Rizal town and city are found under Rizal, even when another province has a town of that name", async () => {
    expect(await matchPsgc(cainta)).toMatchObject({ regionCode: "040000000", provinceCode: "045800000", cityCode: "045805000", barangayCode: expect.stringMatching(/^045805/) });
    expect(await matchPsgc(antipolo)).toMatchObject({ cityCode: "045802000", barangayCode: expect.stringMatching(/^045802/) });
  });

  test("a barangay the list doesn't know still returns the levels above it", async () => {
    const match = await matchPsgc({ ...cainta, places: ["Nowhere Village"] });
    expect(match).toEqual({ regionCode: "040000000", provinceCode: "045800000", cityCode: "045805000", barangayCode: undefined });
  });

  test("an unknown city keeps the Region and Province", async () => {
    expect(await matchPsgc({ region: "Calabarzon", province: "Rizal", city: "Atlantis", places: [] })).toEqual({ regionCode: "040000000", provinceCode: "045800000" });
  });

  test("works outside the delivery area too; checkout decides what to do with it", async () => {
    expect(await matchPsgc(cebu)).toMatchObject({ regionCode: "070000000", cityCode: "072217000" });
  });
});

describe("matching a spot to the profile form's lists", () => {
  test("Metro Manila is a Province there", () => {
    expect(matchLocation(commonwealth)).toMatchObject({ province: "Metro Manila", city: "Quezon City", barangay: "Commonwealth" });
  });

  test("fills the postal code when the city has only one", () => {
    expect(matchLocation(cainta)).toEqual({ province: "Rizal", city: "Cainta", barangay: "San Juan", postalCode: "1900" });
  });

  test("an unknown city keeps the Province", () => {
    expect(matchLocation({ province: "Rizal", city: "Atlantis", places: [] })).toEqual({ province: "Rizal" });
  });
});
