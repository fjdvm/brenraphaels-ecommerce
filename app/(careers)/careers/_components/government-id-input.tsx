"use client";

import { useState, type ChangeEvent } from "react";

import { Input } from "@/components/ui/input";
import { fieldClass } from "@/components/ui/field-styles";
import { displayGovernmentId, governmentIdDigitsMessage, hasOnlyGovernmentIdCharacters, type GovernmentIdKind } from "@/lib/validators/government-id";

import { Field, fieldProps } from "./field";

/**
 * A government ID number that dashes itself as it is typed. Letters and symbols are not stripped: they stay where
 * they were typed with a message beside them, and the save refuses them too.
 */
export function GovernmentIdInput({ kind, label, hint, initial, serverError }: { kind: GovernmentIdKind; label: string; hint: string; initial: string; serverError?: string }) {
  const [value, setValue] = useState(() => displayGovernmentId(kind, initial));
  const id = `details-${kind}`;
  const error = hasOnlyGovernmentIdCharacters(value) ? serverError : governmentIdDigitsMessage(kind);

  function change(event: ChangeEvent<HTMLInputElement>) {
    setValue(displayGovernmentId(kind, event.target.value));
  }

  return (
    <Field id={id} label={label} error={error} hint={hint}>
      <Input {...fieldProps(id, error)} name={kind} value={value} onChange={change} inputMode="numeric" autoComplete="off" maxLength={30} className={fieldClass} />
    </Field>
  );
}
