import Link from "next/link";
import type { FormEventHandler } from "react";

import { LocationFields } from "@/components/features/auth/location-fields";
import { CharacterCount, useCharacterCount } from "@/components/ui/character-count";
import { fieldClass, fieldLabelClass } from "@/components/ui/field-styles";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/password-input";
import {
  sanitizeEmailInput,
  sanitizeNameInput,
  sanitizePhoneInput,
  sanitizePostalCodeInput,
  sanitizeStreetInput,
} from "@/components/features/customer/input-sanitizers";

export type FieldErrors = Record<string, string[] | undefined>;

type FieldProps = {
  name: string;
  label: string;
  type?: "date" | "email" | "password" | "tel" | "text";
  autoComplete?: string;
  maxLength: number;
  optional?: boolean;
  defaultValue?: string;
  error?: string;
  disabled?: boolean;
  onInput?: FormEventHandler<HTMLInputElement>;
  /** Shows "0/100" under the field. */
  counted?: boolean;
};

export function Field({
  name,
  label,
  type = "text",
  autoComplete,
  maxLength,
  optional,
  defaultValue,
  error,
  disabled,
  onInput,
  counted,
}: FieldProps) {
  const errorId = `${name}-error`;
  const [countLength, countField] = useCharacterCount<HTMLInputElement>();
  const Control = type === "password" ? PasswordInput : Input;
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={name} required={!optional} className={fieldLabelClass}>
        {label}
        {optional ? (
          <span className="ml-1 font-normal text-muted">(optional)</span>
        ) : null}
      </Label>
      <Control
        id={name}
        name={name}
        className={fieldClass}
        {...(type === "password" ? {} : { type })}
        autoComplete={autoComplete}
        maxLength={maxLength}
        defaultValue={defaultValue}
        disabled={disabled}
        inputMode={type === "tel" ? "tel" : undefined}
        autoCapitalize={type === "email" ? "none" : undefined}
        spellCheck={type === "text" ? undefined : false}
        onInput={(event) => {
          onInput?.(event);
          countField.onInput(event);
        }}
        ref={counted ? countField.ref : undefined}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? errorId : undefined}
        required={!optional}
      />
      {counted ? <CharacterCount length={countLength} max={maxLength} /> : null}
      {error ? (
        <p id={errorId} className="text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function FieldError({ error }: { error?: string }) {
  return error ? (
    <p className="text-sm text-red-700" role="alert">
      {error}
    </p>
  ) : null;
}

type NameFieldsProps = {
  errors: FieldErrors;
  defaults?: { firstName?: string; middleName?: string; lastName?: string };
};

export function NameFields({ errors, defaults }: NameFieldsProps) {
  return (
    <>
      <Field
        name="firstName"
        label="First name"
        autoComplete="given-name"
        maxLength={50}
        defaultValue={defaults?.firstName}
        error={errors.firstName?.[0]}
        onInput={sanitizeNameInput}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          name="middleName"
          label="Middle name"
          autoComplete="additional-name"
          maxLength={50}
          optional
          defaultValue={defaults?.middleName}
          error={errors.middleName?.[0]}
          onInput={sanitizeNameInput}
        />
        <Field
          name="lastName"
          label="Last name"
          autoComplete="family-name"
          maxLength={50}
          defaultValue={defaults?.lastName}
          error={errors.lastName?.[0]}
          onInput={sanitizeNameInput}
        />
      </div>
    </>
  );
}

export function DeliveryFields({
  errors,
  provinces,
}: {
  errors: FieldErrors;
  provinces: string[];
}) {
  return (
    <>
      <Field
        name="contactNumber"
        label="Contact number"
        type="tel"
        autoComplete="tel"
        maxLength={30}
        error={errors.contactNumber?.[0]}
        onInput={sanitizePhoneInput}
      />
      <Field
        name="street"
        label="Street"
        autoComplete="street-address"
        maxLength={100}
        counted
        error={errors.street?.[0]}
        onInput={sanitizeStreetInput}
      />
      <LocationFields provinces={provinces} errors={errors} />
      <Field
        name="postalCode"
        label="Postal code"
        autoComplete="postal-code"
        maxLength={4}
        error={errors.postalCode?.[0]}
        onInput={sanitizePostalCodeInput}
      />
      <p className="text-sm text-on-surface-variant">
        This becomes your Home Address and your Default address.
      </p>
    </>
  );
}

const newTab = { target: "_blank", rel: "noopener noreferrer" } as const;

/** The terms checkbox. Sign-up does not ask about marketing emails. */
export function PreferenceFields({ errors }: { errors: FieldErrors }) {
  return (
    <>
      <div className="space-y-2">
        <Label className="flex min-h-11 items-start gap-3 font-normal" htmlFor="terms">
          <input id="terms" type="checkbox" name="terms" className="mt-0.5 size-5 shrink-0" required />
          <span>
            I accept the{" "}
            <Link className="text-primary underline" href="/terms" {...newTab}>
              Terms of Service
            </Link>{" "}
            and{" "}
            <Link className="text-primary underline" href="/privacy" {...newTab}>
              Privacy Policy
            </Link>
            .
            <span aria-hidden="true" className="ml-0.5 text-red-700">
              *
            </span>
          </span>
        </Label>
        <FieldError error={errors.terms?.[0]} />
      </div>
    </>
  );
}
