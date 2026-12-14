"use client";

import { useState } from "react";

import { fieldClass } from "@/components/ui/field-styles";
import { Input } from "@/components/ui/input";
import { Field, fieldProps } from "@/app/(careers)/careers/_components/field";

type Side = { id: string; label: string; name: string; defaultValue: string; error?: string };

/** A Started / Ended pair of month inputs. The end can't be before the start, and that shows as soon as either changes (not only when the profile is saved). */
export function MonthRange({ start, end, endLabel }: { start: Side; end: Side; endLabel: string }) {
  const [from, setFrom] = useState(start.defaultValue);
  const [to, setTo] = useState(end.defaultValue);
  const backwards = Boolean(from && to && to < from);
  const endError = backwards ? `${endLabel} can't be before the start date` : end.error;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field id={start.id} label={start.label} error={start.error}>
        <Input {...fieldProps(start.id, start.error)} name={start.name} type="month" defaultValue={start.defaultValue} onChange={(event) => setFrom(event.target.value)} max={to || undefined} className={fieldClass} />
      </Field>
      <Field id={end.id} label={end.label} error={endError}>
        <Input {...fieldProps(end.id, endError)} name={end.name} type="month" defaultValue={end.defaultValue} onChange={(event) => setTo(event.target.value)} min={from || undefined} className={fieldClass} />
      </Field>
    </div>
  );
}
