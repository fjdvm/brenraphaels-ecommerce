// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

vi.mock("@/app/(careers)/careers/(portal)/profile/actions", () => ({ submitApplicantProfile: vi.fn(), submitApplicantDocument: vi.fn() }));

import { LocationPicker } from "@/app/(careers)/careers/_components/location-picker";
import { ApplicantProfileForm } from "@/app/(careers)/careers/(portal)/profile/applicant-profile-form";
import { splitLocation } from "@/lib/careers/location-value";

afterEach(cleanup);

const choices = {
  Cebu: ["Cebu City", "Mandaue City"],
  "Metro Manila": ["Quezon City", "Binondo, Manila"],
};
const submitted = () => (document.querySelector('input[name="location"]') as HTMLInputElement).value;
const province = () => screen.getByLabelText("Province") as HTMLSelectElement;
const city = () => screen.getByLabelText("City or municipality") as HTMLSelectElement;
const cityNames = () => [...city().options].map((option) => option.textContent).slice(1);

describe("Location picker", () => {
  test("offers Metro Manila as NCR, still stored as Metro Manila", () => {
    render(<LocationPicker choices={choices} value="" />);
    expect([...province().options].map((o) => o.textContent)).toEqual(["Choose a province", "Cebu", "NCR (Metro Manila)"]);
    fireEvent.change(province(), { target: { value: "Metro Manila" } });
    fireEvent.change(city(), { target: { value: "Quezon City" } });
    expect(submitted()).toBe("Quezon City, Metro Manila");
  });

  test("choosing a province fills the city list with only that province's cities", () => {
    render(<LocationPicker choices={choices} value="" />);
    expect(city().disabled).toBe(true);
    fireEvent.change(province(), { target: { value: "Cebu" } });
    expect(cityNames()).toEqual(["Cebu City", "Mandaue City"]);
    fireEvent.change(province(), { target: { value: "Metro Manila" } });
    expect(cityNames()).toEqual(["Quezon City", "Binondo, Manila"]);
  });

  test("changing the province clears the city", () => {
    render(<LocationPicker choices={choices} value="" />);
    fireEvent.change(province(), { target: { value: "Cebu" } });
    fireEvent.change(city(), { target: { value: "Cebu City" } });
    expect(submitted()).toBe("Cebu City, Cebu");
    fireEvent.change(province(), { target: { value: "Metro Manila" } });
    expect(city().value).toBe("");
    expect(submitted()).toBe("");
  });

  test("submits City, Province exactly as before, including a city whose name holds a comma", () => {
    render(<LocationPicker choices={choices} value="" />);
    fireEvent.change(province(), { target: { value: "Metro Manila" } });
    fireEvent.change(city(), { target: { value: "Binondo, Manila" } });
    expect(submitted()).toBe("Binondo, Manila, Metro Manila");
  });

  test("an existing profile opens with its Province and City preselected", () => {
    render(<LocationPicker choices={choices} value="Binondo, Manila, Metro Manila" />);
    expect(province().value).toBe("Metro Manila");
    expect(city().value).toBe("Binondo, Manila");
    expect(submitted()).toBe("Binondo, Manila, Metro Manila");
  });

  test("an empty profile submits an empty Location", () => {
    render(<LocationPicker choices={choices} value="" />);
    expect(submitted()).toBe("");
  });

  test("a legacy value that is not in the lists stays selectable and is submitted unchanged", () => {
    render(<LocationPicker choices={choices} value="Quezon City" />);
    expect(province().value).toBe("__current");
    expect(screen.getByRole("option", { name: "Quezon City (current)" })).toBeTruthy();
    expect(city().disabled).toBe(true);
    expect(submitted()).toBe("Quezon City");
    fireEvent.change(province(), { target: { value: "Cebu" } });
    expect(submitted()).toBe("");
    fireEvent.change(city(), { target: { value: "Mandaue City" } });
    expect(submitted()).toBe("Mandaue City, Cebu");
  });

  test("shows the server's error beside the city", () => {
    render(<LocationPicker choices={choices} value="" error="Choose a location from the list" />);
    expect(screen.getByRole("alert").textContent).toContain("Choose a location from the list");
    expect(city().getAttribute("aria-invalid")).toBe("true");
  });

  test("splitLocation only matches a Province and City that go together", () => {
    expect(splitLocation("Cebu City, Cebu", choices)).toEqual({ province: "Cebu", city: "Cebu City" });
    expect(splitLocation("Cebu City, Metro Manila", choices)).toBeNull();
    expect(splitLocation("Atlantis", choices)).toBeNull();
  });
});

describe("Profile form Location", () => {
  const noProfile = { fullName: "Jane", phone: null, summary: null, skills: "", education: [], workHistory: [] };

  test("opens with the saved Province and City selected", () => {
    render(<ApplicantProfileForm heading="Profile" fullName="Jane" profile={{ ...noProfile, location: "Cebu City, Cebu" }} locationChoices={choices} />);
    expect(province().value).toBe("Cebu");
    expect(city().value).toBe("Cebu City");
  });
});
