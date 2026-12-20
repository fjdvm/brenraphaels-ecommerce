"use client";

import { useState } from "react";

import { fieldClass } from "@/components/ui/field-styles";
import { Input } from "@/components/ui/input";
import { Field, fieldProps } from "@/app/(careers)/careers/_components/field";
import { joinName, nameCharactersOnly, splitName } from "@/lib/careers/person-name";

/** First, Middle and Last name. The form still submits one `fullName`, joined from the three. */
export function NameFields({ initial, error }: { initial: string; error?: string }) {
  const [parts, setParts] = useState(() => splitName(initial));
  const [touched, setTouched] = useState(false);
  const missing = touched && (!parts.first.trim() || !parts.last.trim()) ? "Enter your first and last name." : undefined;
  const shown = error ?? missing;
  const input = (key: keyof typeof parts, label: string, required: boolean) => (
    <Field id={`name-${key}`} label={label} required={required} error={key === "first" ? shown : undefined}>
      <Input {...fieldProps(`name-${key}`, key === "first" ? shown : undefined)} required={required} value={parts[key]} autoComplete={key === "first" ? "given-name" : key === "last" ? "family-name" : "additional-name"} maxLength={70}
        onChange={(event) => setParts((current) => ({ ...current, [key]: nameCharactersOnly(event.target.value) }))} onBlur={() => setTouched(true)} className={fieldClass} />
    </Field>
  );
  return (
    <>
      <input type="hidden" name="fullName" value={joinName(parts)} />
      <div className="grid gap-5 sm:grid-cols-3 sm:gap-4">
        {input("first", "First name", true)}
        {input("middle", "Middle name", false)}
        {input("last", "Last name", true)}
      </div>
    </>
  );
}
