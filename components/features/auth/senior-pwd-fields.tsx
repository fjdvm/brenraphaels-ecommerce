"use client";

import { Check, ShieldCheck, Upload } from "lucide-react";
import { useRef, useState } from "react";

import { Field, type FieldErrors } from "@/components/features/auth/customer-details-fields";
import { Label } from "@/components/ui/label";
import { idTypes, type IdType } from "@/lib/senior-pwd/id-fields";
import { findIdExpiry, findIdNumber, findIdType, readIdPhotoText } from "@/lib/senior-pwd/id-photo-reading";
import { readSeniorPwdIdPhoto } from "@/lib/senior-pwd/read-id-photo-action";

const typeLabels: Record<IdType, string> = { senior: "Senior Citizen ID", pwd: "PWD ID" };

function Radio({ id, name, value, label, onChange, checked }: {
  id: string; name: string; value: string; label: string; onChange?: () => void; checked?: boolean;
}) {
  return (
    <Label className="flex min-h-11 items-center gap-2 font-normal" htmlFor={id}>
      <input checked={checked} className="size-5" id={id} name={name} onChange={onChange} type="radio" value={value} />
      {label}
    </Label>
  );
}

function PhotoPicker({ name, label, hint, required, error, onPick }: {
  name: string; label: string; hint: string; required?: boolean; error?: string; onPick?: (file: File) => void;
}) {
  const [fileName, setFileName] = useState<string>();
  return (
    <div className="flex flex-col gap-1.5">
      <label className="flex min-h-[113px] cursor-pointer flex-col items-center justify-center gap-1 border border-dashed border-primary bg-white px-4 py-4 text-center text-sm font-medium text-ink focus-within:ring-2 focus-within:ring-ring">
        {fileName ? <Check aria-hidden className="size-5 text-success" /> : <Upload aria-hidden className="size-5 text-primary" />}
        <span>{fileName ? `${fileName} · chosen` : label}</span>
        <span className="text-xs font-normal text-body">{fileName ? "Tap to replace" : hint}</span>
        <input
          accept="image/jpeg,image/png"
          aria-invalid={Boolean(error)}
          aria-label={`${label}${required ? " (required)" : ""}`}
          className="sr-only"
          name={name}
          onChange={(event) => {
            const file = event.target.files?.[0];
            setFileName(file?.name);
            if (file) onPick?.(file);
          }}
          type="file"
        />
      </label>
      {error ? <p className="text-sm text-red-700" role="alert">{error}</p> : null}
    </div>
  );
}

/**
 * "Are you a Senior Citizen or PWD?" and, for a yes, the ID's type, number and photo(s). The discount is then applied
 * automatically on every Order once Staff approve the ID, so checkout never asks. `askFirst` is false where the Customer has
 * already said yes (Account settings), which shows the ID fields straight away.
 */
type Reading = { state: "idle" } | { state: "reading" } | { state: "read"; number: string } | { state: "unread" };
type ExpiryReading = "idle" | "reading" | "read" | "unread";

/** What one photo gave: each field, or undefined when it was not on the photo. */
type PhotoFields = { idType?: IdType; number?: string; expiry?: string; noExpiryPrinted?: boolean };

/**
 * Reads the chosen photo on the server with the ID reader (owner's decision, 2026-12-04), and in the browser (Tesseract)
 * only when the reader is unavailable. Nothing read is kept before Send.
 */
async function readPhoto(file: File): Promise<PhotoFields> {
  try {
    const form = new FormData();
    form.set("photo", file);
    const read = await readSeniorPwdIdPhoto(form);
    if (read.ok) {
      return { idType: read.idType ?? undefined, number: read.idNumber ?? undefined, expiry: read.expiresOn ?? undefined,
        noExpiryPrinted: read.noExpiryPrinted };
    }
  } catch {
    // Fall through to the browser's own reading.
  }
  try {
    const text = await readIdPhotoText(file);
    return { idType: findIdType(text), number: findIdNumber(text), expiry: findIdExpiry(text) };
  } catch {
    return {};
  }
}

/**
 * Reads the ID type, number and expiry date off a chosen photo and fills the number and date, replacing whatever was
 * typed, so the Customer only checks them. Both fields are disabled while a photo is being read, so nothing typed
 * meanwhile can be mistaken for what the card says. The number read also goes to the server as `idNumberRead`, where it is only compared with
 * the number sent (Staff see "differs"); it is never kept. Staff still confirm the expiry before approving.
 */
function useIdReading() {
  const container = useRef<HTMLDivElement>(null);
  const [reading, setReading] = useState<Reading>({ state: "idle" });
  const [expiryReading, setExpiryReading] = useState<ExpiryReading>("idle");
  const [idType, setIdType] = useState<IdType>();
  const [noExpiry, setNoExpiry] = useState(false);
  const [pending, setPending] = useState(false);
  const latest = useRef(0);

  function fill(name: string, value: string) {
    const input = container.current?.querySelector<HTMLInputElement>(`input[name="${name}"]`);
    if (input) input.value = value;
  }

  function emptyField(name: string) {
    const input = container.current?.querySelector<HTMLInputElement>(`input[name="${name}"]`);
    return Boolean(input && !input.value.trim());
  }

  async function read(file: File) {
    const attempt = ++latest.current;
    setPending(true);
    setReading((current) => (current.state === "read" ? current : { state: "reading" }));
    setExpiryReading((current) => (current === "read" ? current : "reading"));
    const { idType: type, number, expiry, noExpiryPrinted } = await readPhoto(file);
    if (attempt !== latest.current) return;
    setPending(false);
    if (type) setIdType((current) => current ?? type);
    if (number) {
      setReading({ state: "read", number });
      fill("idNumber", number);
    } else {
      setReading((current) => (current.state === "read" ? current : { state: "unread" }));
    }
    if (expiry) {
      setExpiryReading("read");
      fill("idExpiry", expiry);
    } else {
      setExpiryReading((current) => (current === "read" ? current : "unread"));
      if (noExpiryPrinted && emptyField("idExpiry")) setNoExpiry(true);
    }
  }

  /** A back photo is read whenever the front left something unread. */
  const needsMore = reading.state !== "read" || (expiryReading !== "read" && !noExpiry) || !idType;

  return { container, reading, expiryReading, pending, read, idType, setIdType, noExpiry, setNoExpiry, needsMore };
}

export function SeniorPwdFields({ errors, askFirst = true }: { errors: FieldErrors; askFirst?: boolean }) {
  const [yes, setYes] = useState(!askFirst);
  const { container, reading, expiryReading, pending, read, idType, setIdType, noExpiry, setNoExpiry, needsMore } = useIdReading();
  return (
    <>
      {askFirst ? (
        <fieldset className="space-y-2">
          <legend className="font-medium">
            Are you a Senior Citizen or PWD?
            <span aria-hidden="true" className="ml-0.5 text-red-700">*</span>
          </legend>
          <p className="text-sm text-on-surface-variant">Verified Senior Citizens and PWDs get a discount on every order, applied automatically.</p>
          <div className="flex gap-6">
            <Radio id="senior-pwd-yes" label="Yes" name="seniorPwd" onChange={() => setYes(true)} value="yes" />
            <Radio id="senior-pwd-no" label="No" name="seniorPwd" onChange={() => setYes(false)} value="no" />
          </div>
          {errors.seniorPwd?.[0] ? <p className="text-sm text-red-700" role="alert">{errors.seniorPwd[0]}</p> : null}
        </fieldset>
      ) : null}
      {yes ? (
        <>
          <fieldset className="space-y-2">
            <legend className="font-medium">ID type<span aria-hidden="true" className="ml-0.5 text-red-700">*</span></legend>
            <div className="flex flex-wrap gap-6">
              {idTypes.map((type) => (
                <Radio
                  checked={idType === type}
                  id={`senior-pwd-type-${type}`}
                  key={type}
                  label={typeLabels[type]}
                  name="idType"
                  onChange={() => setIdType(type)}
                  value={type}
                />
              ))}
            </div>
            {errors.idType?.[0] ? <p className="text-sm text-red-700" role="alert">{errors.idType[0]}</p> : null}
          </fieldset>
          <div className="flex flex-col gap-4" ref={container}>
          <div className="flex flex-col gap-2">
            <Field autoComplete="off" disabled={pending} error={errors.idNumber?.[0]} label="ID number" maxLength={30} name="idNumber" />
            <input name="idNumberRead" type="hidden" value={reading.state === "read" ? reading.number : ""} />
            <p aria-live="polite" className="text-xs text-body">
              {pending || reading.state === "reading" ? "Reading your ID…"
                : reading.state === "read" ? "Read from your ID: check it matches the number on the card."
                  : reading.state === "unread" ? "We couldn't read the number from the photo; please type it."
                    : "Choose a photo of your ID and we'll fill in the type, number and date for you to check."}
            </p>
          </div>
          <div className="flex flex-col gap-2">
            {noExpiry ? null : <Field disabled={pending} error={errors.idExpiry?.[0]} label="ID valid until" maxLength={10} name="idExpiry" type="date" />}
            <Label className="flex min-h-11 items-center gap-2 font-normal" htmlFor="senior-pwd-no-expiry">
              <input checked={noExpiry} className="size-5" id="senior-pwd-no-expiry" name="noExpiry" onChange={(event) => setNoExpiry(event.target.checked)} type="checkbox" />
              My ID shows no expiry date
            </Label>
            <p aria-live="polite" className="text-xs text-body">
              {noExpiry ? "Our team will still check your ID."
                : pending || expiryReading === "reading" ? "Reading the date from your ID…"
                  : expiryReading === "read" ? "Read from your ID: check it matches the date on the card."
                    : expiryReading === "unread" ? "We couldn't read the date from the photo; please type it."
                      : "Choose a photo of your ID and we'll fill in the date for you to check."}
            </p>
            {errors.idExpiry?.[0] && noExpiry ? <p className="text-sm text-red-700" role="alert">{errors.idExpiry[0]}</p> : null}
          </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <PhotoPicker error={errors.idFront?.[0]} hint="JPEG or PNG up to 5 MB" label="Front of ID" name="idFront" onPick={(file) => void read(file)} required />
            <PhotoPicker
              error={errors.idBack?.[0]}
              hint="JPEG or PNG up to 5 MB"
              label="Back of ID (if the number is there)"
              name="idBack"
              onPick={(file) => { if (needsMore) void read(file); }}
            />
          </div>
          <p className="flex items-start gap-3 bg-lavender-soft p-4 text-xs leading-normal tracking-wide text-ink">
            <ShieldCheck aria-hidden className="size-[18px] shrink-0 text-primary" />
            Our team checks your ID (usually within 2 hours). We delete the photo after checking and keep only that you&apos;re verified. Until then your orders are at full price. Bring the ID if you pick up in store.
          </p>
        </>
      ) : null}
    </>
  );
}
