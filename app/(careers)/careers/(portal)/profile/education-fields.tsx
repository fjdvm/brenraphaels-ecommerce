"use client";

import { useState } from "react";

import { fieldClass } from "@/components/ui/field-styles";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Field, fieldProps } from "@/app/(careers)/careers/_components/field";
import { SCHOOLS, QUALIFICATIONS } from "@/lib/careers/profile-options";
import { NOT_APPLICABLE, OTHER_FIELD_MAX_LENGTH, OTHER_OPTION, choiceFor, fieldOfStudyChoices, isElementary, otherFieldProblem } from "@/lib/careers/field-of-study";
import type { ApplicantProfile } from "@/lib/careers/profile";
import type { Suggested } from "@/lib/careers/profile-form-rows";
import { ComboInput } from "./combo-input";
import { MonthRange } from "./month-range";
import { SuggestedTag } from "./resume-suggest";

type Education = ApplicantProfile["education"][number] & Suggested;
type Errors = Record<string, string | undefined>;

/**
 * Field of study as a dropdown that can be changed again at any time, with Other for a field not on the list and N/A (not asked)
 * for Elementary. Exactly one input named fieldOfStudy is always present so the form's rows read back the same.
 */
function FieldOfStudy({ id, qualification, initial, error }: { id: string; qualification: string; initial: string; error?: string }) {
  const [choice, setChoice] = useState(() => choiceFor(initial));
  const [typed, setTyped] = useState(() => (choiceFor(initial) === OTHER_OPTION ? initial : ""));
  const na = isElementary(qualification);
  const problem = choice === OTHER_OPTION ? otherFieldProblem(typed) : null;
  return (
    <>
      <Field id={id} label="Field of study" error={error} hint={na ? "Not needed for Elementary." : undefined}>
        <Select id={id} aria-label="Field of study" value={na ? "" : choice} disabled={na} onChange={(event) => setChoice(event.target.value)} className={fieldClass} aria-invalid={error ? true : undefined}>
          <option value="">{na ? NOT_APPLICABLE : "Choose a field of study"}</option>
          {fieldOfStudyChoices.map((option) => <option key={option} value={option}>{option === OTHER_OPTION ? "Other (type your own)" : option}</option>)}
        </Select>
      </Field>
      {na || choice !== OTHER_OPTION ? <input type="hidden" name="fieldOfStudy" value={na ? NOT_APPLICABLE : choice} /> : (
        <Field id={`${id}-other`} label="Your field of study" error={problem ?? undefined} hint={`Up to ${OTHER_FIELD_MAX_LENGTH} characters`}>
          <Input {...fieldProps(`${id}-other`, problem ?? undefined)} name="fieldOfStudy" value={typed} onChange={(event) => setTyped(event.target.value.replace(/[^\p{L}\p{M}\p{N}\s'’.,&()/+:-]/gu, "").slice(0, OTHER_FIELD_MAX_LENGTH))} maxLength={OTHER_FIELD_MAX_LENGTH} autoComplete="off" className={fieldClass} />
        </Field>
      )}
    </>
  );
}

export function EducationFields({ item, index, errors, remove }: { item?: Education; index: number; errors: Errors; remove: () => void }) {
  const id = (name: string) => `education-${index}-${name}`;
  const [qualification, setQualification] = useState(item?.qualification ?? "");
  return (
    <fieldset className="grid gap-4 border border-line p-5">
      <legend className="px-1 text-sm font-medium text-primary">Education {index + 1}</legend>
      {item?.suggested ? <SuggestedTag /> : null}
      <Field id={id("school")} label="School" required error={errors[id("school")]}>
        <ComboInput options={SCHOOLS} {...fieldProps(id("school"), errors[id("school")])} required name="school" maxLength={200} defaultValue={item?.school ?? ""} className={fieldClass} />
      </Field>
      <Field id={id("qualification")} label="Qualification" required error={errors[id("qualification")]}>
        <ComboInput options={QUALIFICATIONS} {...fieldProps(id("qualification"), errors[id("qualification")])} required name="qualification" maxLength={200} value={qualification} onChange={(event) => setQualification(event.target.value)} className={fieldClass} />
      </Field>
      <FieldOfStudy id={id("fieldOfStudy")} qualification={qualification} initial={item?.fieldOfStudy ?? ""} error={errors[id("fieldOfStudy")]} />
      <MonthRange
        start={{ id: id("startedOn"), label: "Started", name: "educationStartedOn", defaultValue: item?.startedOn ?? "", error: errors[id("startedOn")] }}
        end={{ id: id("completedOn"), label: "Completed", name: "completedOn", defaultValue: item?.completedOn ?? "", error: errors[id("completedOn")] }}
        endLabel="Completion date"
      />
      <button type="button" onClick={remove} className="justify-self-start text-sm font-medium tracking-[0.35px] text-primary underline underline-offset-2">Remove education</button>
    </fieldset>
  );
}
