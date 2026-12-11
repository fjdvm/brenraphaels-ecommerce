"use client";

import { useState } from "react";

import { fieldClass } from "@/components/ui/field-styles";
import { Select } from "@/components/ui/select";
import { joinLocation, splitLocation } from "@/lib/careers/location-value";

import { Field, fieldProps } from "./field";

/** Stands for a stored Location that is not in the lists, so it stays selectable until another Province is picked. */
const keepCurrent = "__current";

/** Applicants look for NCR, not "Metro Manila": the stored value stays "Metro Manila", only its label and place in the list change. */
const provinceLabel = (name: string) => (name === "Metro Manila" ? "NCR (Metro Manila)" : name);

/**
 * Province, then City or municipality filled from it. It submits one `location` value, "City, Province", exactly
 * as before. A stored value that no longer matches the lists is offered as the first Province choice and kept.
 */
export function LocationPicker({ choices, value, error }: { choices: Record<string, string[]>; value: string; error?: string }) {
  const matched = value ? splitLocation(value, choices) : null;
  const [province, setProvince] = useState(matched?.province ?? (value ? keepCurrent : ""));
  const [city, setCity] = useState(matched?.city ?? "");
  const cities = province === keepCurrent ? [] : (choices[province] ?? []);
  const submitted = province === keepCurrent ? value : province && city ? joinLocation(city, province) : "";

  return (
    <div className="grid gap-5 sm:grid-cols-2 sm:gap-4">
      <input type="hidden" name="location" value={submitted} />
      <Field id="location-province" label="Province">
        <Select {...fieldProps("location-province")} value={province} onChange={(event) => { setProvince(event.target.value); setCity(""); }} className={fieldClass}>
          <option value="">Choose a province</option>
          {value && !matched ? <option value={keepCurrent}>{value} (current)</option> : null}
          {Object.keys(choices).sort((a, b) => provinceLabel(a).localeCompare(provinceLabel(b), "en")).map((name) => <option key={name} value={name}>{provinceLabel(name)}</option>)}
        </Select>
      </Field>
      <Field id="location-city" label="City or municipality" error={error}>
        <Select {...fieldProps("location-city", error)} value={city} disabled={!province || province === keepCurrent} onChange={(event) => setCity(event.target.value)} className={fieldClass}>
          <option value="">Choose a city or municipality</option>
          {cities.map((name) => <option key={name} value={name}>{name}</option>)}
        </Select>
      </Field>
    </div>
  );
}
