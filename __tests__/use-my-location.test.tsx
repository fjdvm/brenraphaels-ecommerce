// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { FILLED_MESSAGE, UseMyLocation } from "@/components/features/address/use-my-location";
import { LocateError, locateAddress, matchQuery, type LocatedAddress } from "@/lib/address/locate";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const found: LocatedAddress = { psgc: { regionCode: "130000000" }, profile: { province: "Metro Manila" }, street: "12 Kalayaan Ave", postalCode: "1121" };
const click = () => fireEvent.click(screen.getByRole("button", { name: "Use my location" }));

describe("the Use my location button", () => {
  test("hands the match to the form and says to check it", async () => {
    const onLocated = vi.fn(() => undefined);
    render(<UseMyLocation locate={async () => found} onLocated={onLocated} />);
    click();
    expect(await screen.findByText(FILLED_MESSAGE)).toBeTruthy();
    expect(onLocated).toHaveBeenCalledWith(found);
  });

  test("shows the form's own message, e.g. outside the delivery area", async () => {
    render(<UseMyLocation locate={async () => found} onLocated={() => "We deliver only within Metro Manila (NCR) and Rizal."} />);
    click();
    expect(await screen.findByText(/We deliver only within/)).toBeTruthy();
  });

  test("blocked location access leaves the form alone and says what to do", async () => {
    const onLocated = vi.fn();
    render(<UseMyLocation locate={async () => { throw new LocateError("denied"); }} onLocated={onLocated} />);
    click();
    expect(await screen.findByText(/Location access is off/)).toBeTruthy();
    expect(onLocated).not.toHaveBeenCalled();
  });
});

describe("looking the location up", () => {
  test("sends the map's names to the match endpoint, smallest place first", () => {
    const q = matchQuery({ house_number: "12", road: "Kalayaan Avenue", neighbourhood: "Phase 1", suburb: "Commonwealth", city: "Quezon City", region: "Metro Manila", postcode: "1121" });
    expect(q.get("region")).toBe("Metro Manila");
    expect(q.get("city")).toBe("Quezon City");
    expect(q.getAll("place")).toEqual(["Phase 1", "Commonwealth"]);
    expect(q.get("street")).toBe("12 Kalayaan Avenue");
    expect(q.get("postcode")).toBe("1121");
  });

  test("a spot outside the Philippines is not looked up further", async () => {
    vi.stubGlobal("navigator", { geolocation: { getCurrentPosition: (ok: PositionCallback) => ok({ coords: { latitude: 1.3, longitude: 103.8 } } as GeolocationPosition) } });
    const fetcher = vi.fn(async () => Response.json({ address: { country_code: "sg" } }));
    await expect(locateAddress(fetcher)).rejects.toThrow("not-found");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
