"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/** Whether a field stands in the way: shown (not inside a `hidden` step) and not meeting its own rules. */
function blocks(field: Field) {
  if (field instanceof HTMLInputElement && field.type === "hidden") return false;
  if (field.closest("[hidden], [inert]")) return false;
  // A required field still waiting to be enabled (a city before its province) is not filled in yet.
  if (field.disabled) return field.required && !field.value;
  // Spaces alone do not fill in a required text field.
  const typed = field instanceof HTMLTextAreaElement || (field instanceof HTMLInputElement && !["checkbox", "radio", "file"].includes(field.type));
  if (field.required && typed && !field.value.trim()) return true;
  return !field.checkValidity();
}

/** Whether every shown field of the form meets its own rules (required, pattern, min/max length, type). */
export function formMeetsRequirements(form: HTMLFormElement) {
  return !Array.from(form.querySelectorAll<Field>("input, select, textarea")).some(blocks);
}

/** Calls `onChange` whenever the form might have changed; returns the cleanup. Reads the page only. */
function watchForm(form: HTMLFormElement, onChange: () => void) {
  const onReset = () => queueMicrotask(onChange);
  form.addEventListener("input", onChange);
  form.addEventListener("change", onChange);
  form.addEventListener("reset", onReset);
  const observer = new MutationObserver(onChange);
  observer.observe(form, {
    attributes: true,
    attributeFilter: ["hidden", "disabled", "required", "inert", "value", "checked"],
    childList: true,
    subtree: true,
  });
  return () => {
    form.removeEventListener("input", onChange);
    form.removeEventListener("change", onChange);
    form.removeEventListener("reset", onReset);
    observer.disconnect();
  };
}

type Extra = (form: HTMLFormElement) => boolean;

/** The shared engine: `attach` takes the element to watch from, `formOf` finds its form. */
function useReady<T extends HTMLElement>(formOf: (element: T) => HTMLFormElement | null, extra?: Extra, onAttach?: (element: T | null) => void) {
  const [ready, setReady] = useState(false);
  const form = useRef<HTMLFormElement | null>(null);
  const extraRule = useRef(extra);
  useEffect(() => {
    extraRule.current = extra;
  });

  const check = useCallback(() => {
    const current = form.current;
    if (!current) return;
    setReady(formMeetsRequirements(current) && (extraRule.current?.(current) ?? true));
  }, []);

  const attach = useCallback(
    (element: T | null) => {
      onAttach?.(element);
      form.current = element ? formOf(element) : null;
      if (!form.current) return;
      check();
      return watchForm(form.current, check);
    },
    [check, formOf, onAttach],
  );

  // Values a component sets itself (a picked location, a filled-in address) fire no input event.
  useEffect(check);

  return [ready, attach] as const;
}

const itself = (form: HTMLFormElement) => form;
const ownerForm = (button: HTMLButtonElement) => button.form;

/**
 * Keeps a form's submit button disabled until the form can be sent: every required field filled
 * (a terms checkbox ticked, a radio picked), every field valid, and any extra rule met.
 *
 * `const [ready, ref] = useFormReady()`: give the form `ref`, and its submit button
 * `disabled={!ready || pending}`. `formRef`, when given, is kept pointing at the form too; `extra`
 * adds a rule the fields cannot express (passwords match, the server's own schema). It re-checks on
 * typing, changes, a reset, fields appearing or being hidden, and after every render (for values a
 * component sets itself). It reads only the form on the page; nothing touches the network.
 */
export function useFormReady({ extra, formRef }: { extra?: Extra; formRef?: RefObject<HTMLFormElement | null> } = {}) {
  const keep = useCallback((element: HTMLFormElement | null) => {
    if (formRef) formRef.current = element;
  }, [formRef]);
  return useReady(itself, extra, keep);
}

/** The same check, from a submit button: give the button the returned ref and it watches its own form. */
export function useSubmitReady(extra?: Extra) {
  return useReady(ownerForm, extra);
}

function value(form: HTMLFormElement, name: string) {
  const field = form.elements.namedItem(name);
  return field instanceof HTMLInputElement ? field.value : "";
}

/** The extra rule for a form with a password and its confirmation: both are the same. */
export function confirmedPasswordMatches(form: HTMLFormElement) {
  return value(form, "password") === value(form, "confirmPassword");
}
