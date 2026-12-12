"use client";

import { useCallback, useState, type FormEvent } from "react";

import { cn } from "@/lib/utils";

/**
 * The "0/120" under a text field: how many characters are typed out of the field's limit.
 * It is visual only; the field's own maxLength stops typing at the limit.
 */
export function CharacterCount({ length, max, className }: { length: number; max: number; className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-testid="character-count"
      className={cn(
        "block text-right text-xs font-normal tabular-nums tracking-[0.35px]",
        length >= max ? "text-red-700" : "text-muted",
        className,
      )}
    >
      {length}/{max}
    </span>
  );
}

type TextField = HTMLInputElement | HTMLTextAreaElement;

/**
 * Counts an uncontrolled field's characters: spread the returned props onto the field.
 * The count starts from the field's value when it mounts (a dialog opening again starts
 * fresh) and follows a form reset (React resets a form after its action finishes).
 */
export function useCharacterCount<T extends TextField = TextField>() {
  const [length, setLength] = useState(0);

  const onInput = useCallback((event: FormEvent<T>) => setLength(event.currentTarget.value.length), []);
  const ref = useCallback((element: T | null) => {
    if (!element) return;
    setLength(element.value.length);
    const form = element.form;
    if (!form) return;
    // The reset event fires before the fields are cleared; read the field once it is.
    const onReset = () => queueMicrotask(() => setLength(element.value.length));
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, []);

  return [length, { onInput, ref }] as const;
}
