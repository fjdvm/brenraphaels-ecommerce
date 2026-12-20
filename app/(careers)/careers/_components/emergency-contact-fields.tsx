"use client";

import { useState } from "react";

import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { fieldClass } from "@/components/ui/field-styles";
import { validateOfferDetails, type OfferDetails } from "@/lib/careers/offer-details";
import { restrictApplicantPhoneInput } from "@/lib/careers/phone-input";
import { RELATIONSHIPS } from "@/lib/careers/relationships";

import { Field, fieldProps } from "./field";

const keys = ["emergencyFirstName", "emergencyMiddleName", "emergencyLastName", "emergencyRelationship", "emergencyMobile"] as const;
type Key = (typeof keys)[number];
type Values = Record<Key, string>;

/** Letters, spaces and . ' - only: anything else never reaches a name field (the same characters the server accepts). */
const lettersOnly = (value: string) => value.replace(/[^\p{L}\p{M}\s'.-]/gu, "").replace(/\s{2,}/g, " ").slice(0, 100);

/** The same rules the server applies on Save, run on the emergency contact alone so each field is checked as it is filled in. */
function problems(values: Values): Partial<Record<Key, string>> {
  const result = validateOfferDetails({ ...values });
  return result.ok ? {} : result.errors;
}

/** The Emergency contact section of "Your details": names are letters only, the mobile number is a PH number, and errors show as you go. */
export function EmergencyContactFields({ initial, serverErrors }: { initial: OfferDetails; serverErrors: Partial<Record<keyof OfferDetails, string>> }) {
  const [values, setValues] = useState<Values>(() => Object.fromEntries(keys.map((key) => [key, initial[key]])) as Values);
  const [touched, setTouched] = useState<Partial<Record<Key, boolean>>>({});
  const live = problems(values);
  // A contact needs a first and last name only once any part of it is given, and not before the field has been visited.
  const error = (key: Key) => (touched[key] ? live[key] : undefined) ?? serverErrors[key];
  const set = (key: Key, value: string) => setValues((current) => ({ ...current, [key]: value }));
  const touch = (key: Key) => setTouched((current) => ({ ...current, [key]: true }));

  const name = (key: "emergencyFirstName" | "emergencyMiddleName" | "emergencyLastName", label: string) => (
    <Field id={`details-${key}`} label={label} error={error(key)}>
      <Input {...fieldProps(`details-${key}`, error(key))} name={key} value={values[key]} onChange={(event) => set(key, lettersOnly(event.target.value))} onBlur={() => touch(key)} autoComplete="off" maxLength={100} className={fieldClass} />
    </Field>
  );

  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-3 text-sm font-medium tracking-[0.35px] text-ink">Emergency contact</legend>
      <div className="grid gap-4 sm:grid-cols-3">
        {name("emergencyFirstName", "First name")}
        {name("emergencyMiddleName", "Middle name (optional)")}
        {name("emergencyLastName", "Last name")}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="details-emergencyRelationship" label="Relationship" error={error("emergencyRelationship")}>
          {/* A relationship saved as free text before this was a list matches no option, so it shows unselected and is chosen again. */}
          <Select {...fieldProps("details-emergencyRelationship", error("emergencyRelationship"))} name="emergencyRelationship" value={values.emergencyRelationship} onChange={(event) => { set("emergencyRelationship", event.target.value); touch("emergencyRelationship"); }} className={fieldClass}>
            <option value="">Choose a relationship</option>
            {RELATIONSHIPS.map((option) => <option key={option} value={option}>{option}</option>)}
          </Select>
        </Field>
        <Field id="details-emergencyMobile" label="Mobile number" error={error("emergencyMobile")} hint="Like 0917 123 4567 or +63 917 123 4567">
          <Input {...fieldProps("details-emergencyMobile", error("emergencyMobile"))} name="emergencyMobile" type="tel" inputMode="tel" value={values.emergencyMobile} onChange={(event) => set("emergencyMobile", restrictApplicantPhoneInput(event.target.value))} onBlur={() => touch("emergencyMobile")} autoComplete="off" maxLength={13} className={fieldClass} />
        </Field>
      </div>
    </fieldset>
  );
}
