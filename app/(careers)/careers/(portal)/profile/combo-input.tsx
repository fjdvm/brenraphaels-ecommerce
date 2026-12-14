"use client";

import { useId, type ComponentProps } from "react";

import { Input } from "@/components/ui/input";

/** A text input with a typeahead list of suggestions (a combobox): pick one, or type your own when it isn't listed. */
export function ComboInput({ options, id, ...props }: ComponentProps<typeof Input> & { options: readonly string[] }) {
  const listId = useId();
  return (
    <>
      <Input id={id} list={listId} autoComplete="off" {...props} />
      <datalist id={listId}>{options.map((option) => <option key={option} value={option} />)}</datalist>
    </>
  );
}
