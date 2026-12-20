import { beforeEach, describe, expect, it, vi } from "vitest";

import { MAX_APPLY_DISTANCE_KM, applyDistanceError, clearGeocodeCache, distanceKm } from "@/lib/careers/apply-distance";

const places: Record<string, [number, number]> = {
  "Taguig, Metro Manila": [121.05, 14.52],
  "Ayala Malls Arca South Bazaar": [121.04, 14.5],
  "San Miguel, Bulacan": [120.98, 15.14],
  Taguig: [121.05, 14.52],
  "Iba, Zambales": [119.98, 15.33],
};
const fetcher = vi.fn(async (url: string | URL | Request) => {
  const text = new URL(String(url)).searchParams.get("text") ?? "";
  const at = places[text];
  return Response.json({ features: at ? [{ geometry: { coordinates: at } }] : [] });
}) as unknown as typeof fetch;

describe("apply distance rule", () => {
  beforeEach(() => { clearGeocodeCache(); vi.mocked(fetcher).mockClear(); });

  it("measures kilometres between two points", () => {
    expect(distanceKm({ lat: 14.52, lng: 121.05 }, { lat: 14.52, lng: 121.05 })).toBe(0);
    expect(Math.round(distanceKm({ lat: 14.5, lng: 121 }, { lat: 14.5, lng: 122 }))).toBe(108);
  });

  it("allows an Applicant who lives near the role", async () => {
    await expect(applyDistanceError("Taguig, Metro Manila", "Ayala Malls Arca South Bazaar", { key: "k", fetcher })).resolves.toBeNull();
  });

  it(`refuses an Applicant more than ${MAX_APPLY_DISTANCE_KM} km away`, async () => {
    const message = await applyDistanceError("Iba, Zambales", "Ayala Malls Arca South Bazaar", { key: "k", fetcher });
    expect(message).toMatch(/Iba, Zambales/);
    expect(message).toMatch(/within 50 km/);
    expect(await applyDistanceError("San Miguel, Bulacan", "Ayala Malls Arca South Bazaar", { key: "k", fetcher })).toMatch(/km from/);
  });

  it("falls back to a comma part of the Job Posting location", async () => {
    await expect(applyDistanceError("Iba, Zambales", "Arca South Bazaar, Taguig", { key: "k", fetcher })).resolves.toMatch(/km from/);
  });

  it("allows the Application when it cannot be told", async () => {
    expect(await applyDistanceError("Taguig, Metro Manila", "Ayala Malls Arca South Bazaar", { key: "", fetcher })).toBeNull();
    expect(await applyDistanceError("Nowhere, Atlantis", "Ayala Malls Arca South Bazaar", { key: "k", fetcher })).toBeNull();
    expect(await applyDistanceError(undefined, "Ayala Malls Arca South Bazaar", { key: "k", fetcher })).toBeNull();
    const broken = vi.fn(async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await applyDistanceError("Iba, Zambales", "Ayala Malls Arca South Bazaar", { key: "k", fetcher: broken })).toBeNull();
  });

  it("keeps each place in memory", async () => {
    await applyDistanceError("Taguig, Metro Manila", "Ayala Malls Arca South Bazaar", { key: "k", fetcher });
    await applyDistanceError("Taguig, Metro Manila", "Ayala Malls Arca South Bazaar", { key: "k", fetcher });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
