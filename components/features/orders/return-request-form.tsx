"use client";

import { FileImage, FileVideo, Upload } from "lucide-react";
import { useState, type ChangeEvent, type ReactNode } from "react";

import { CharacterCount } from "@/components/ui/character-count";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { formatPeso } from "@/lib/catalog/currency";
import { evidenceFileError, maxPhotos } from "@/lib/returns/evidence-rules";
import { submitReturn } from "@/lib/returns/return-client";
import {
  returnReasons,
  lotCodeCharacters,
  lotCodeProblems,
  manilaToday,
  validateReturnForm,
  type ReturnReason,
} from "@/lib/returns/return-form";
import {
  bankNameCharacters, digitsOnly, maskAccountNumber, nameCharacters, refundMethodLabels, refundMethods, validateRefundDestination,
  type RefundDestination, type RefundDestinationValues, type RefundMethod,
} from "@/lib/returns/refund-destination";
import type { ReturnOfferLine } from "@/lib/returns/return-offers";

const fieldClass = "w-full border border-line bg-white px-4 py-3 text-sm tracking-[0.35px] outline-none focus:ring-2 focus:ring-ring aria-invalid:border-red-700";
const labelClass = "text-[13px] font-medium tracking-[0.35px] text-ink";
const errorClass = "text-sm text-red-700";
const hintClass = "text-xs text-muted";

/**
 * The Return request: pick whole line items, a reason, a note, photos, a video and the refund details, then confirm
 * before anything uploads. Returns are refund-only (2026-12-06). The dialog stays fixed and its body scrolls.
 */
export function ReturnRequestForm({
  orderId,
  lines,
  paymentMethod,
  refundable,
  savedRefundDestination,
  open,
  onOpenChange,
  onSending,
  onRequested,
  onFailed,
}: {
  orderId: number;
  lines: ReturnOfferLine[];
  paymentMethod: string;
  /** False when there is nothing to refund (an uncollected Cash on Delivery Order): no refund details are asked. */
  refundable: boolean;
  /** Details the Customer confirmed on an earlier Return; they pre-fill the fields but are confirmed again every time. */
  savedRefundDestination: RefundDestination | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called the moment the Customer confirms, so the page can show the Return as requested at once. */
  onSending: () => void;
  onRequested: (number: string) => void;
  /** The server refused or the connection failed: the page rolls the optimistic state back and reopens this form. */
  onFailed: (message: string) => void;
}) {
  const [step, setStep] = useState<"form" | "confirm">("form");
  const [lineIds, setLineIds] = useState<number[]>([]);
  const [reason, setReason] = useState<ReturnReason | "">("");
  const [note, setNote] = useState("");
  const [lotCodes, setLotCodes] = useState<Record<number, string>>({});
  const [expiryDate, setExpiryDate] = useState("");
  const [photos, setPhotos] = useState<File[]>([]);
  const [video, setVideo] = useState<File | null>(null);
  const [destination, setDestination] = useState<RefundDestinationValues>({
    method: savedRefundDestination?.method ?? "", accountName: savedRefundDestination?.accountName ?? "",
    accountNumber: savedRefundDestination?.accountNumber ?? "", bankName: savedRefundDestination?.bankName ?? "",
  });
  const [destinationConfirmed, setDestinationConfirmed] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<string>();

  /** A GCash or Maya number is 11 digits (09XXXXXXXXX); a bank account number is up to 20. */
  const accountNumberMax = destination.method === "bank-transfer" ? 20 : 11;
  const errors = validateReturnForm({ orderLineIds: lineIds, reason, note, photos, video, lotCodes, expiryDate });
  const lotProblems = showErrors ? lotCodeProblems({ orderLineIds: lineIds, lotCodes }) : [];
  // A wrong or oversized file is called out as soon as it is chosen; the rest waits for a submit attempt.
  const photoFileError = photos.map((photo) => evidenceFileError(photo, "photo")).find(Boolean)
    ?? (photos.length > maxPhotos ? errors.photos : undefined);
  const asksForRefundDestination = refundable;
  const destinationErrors = asksForRefundDestination ? validateRefundDestination(destination) : {};
  const confirmError = asksForRefundDestination && !destinationConfirmed ? "Confirm your refund details before continuing." : undefined;
  const shown = {
    orderLineIds: showErrors ? errors.orderLineIds : undefined,
    reason: showErrors ? errors.reason : undefined,
    note: errors.note,
    photos: photoFileError ?? (showErrors ? errors.photos : undefined),
    video: video ? errors.video : showErrors ? errors.video : undefined,
    lotCodes: showErrors ? errors.lotCodes : undefined,
    expiryDate: showErrors ? errors.expiryDate : undefined,
  };

  // Review request waits until every required part is given and the refund details are confirmed.
  const complete = Object.keys(errors).length === 0 && Object.keys(destinationErrors).length === 0 && !confirmError;
  // What still holds the button back, said once under it so the Customer knows what to do next.
  const stillNeeded = [...new Set([...Object.values(errors), ...Object.values(destinationErrors), confirmError].filter(Boolean))];

  function toggleLine(id: number) {
    setLineIds((current) => (current.includes(id) ? current.filter((value) => value !== id) : [...current, id]));
  }

  function addPhotos(event: ChangeEvent<HTMLInputElement>) {
    const chosen = Array.from(event.target.files ?? []);
    event.target.value = "";
    setPhotos((current) => [...current, ...chosen]);
  }

  function review() {
    setShowErrors(true);
    if (Object.keys(errors).length === 0 && Object.keys(destinationErrors).length === 0 && !confirmError) {
      setMessage(undefined);
      setStep("confirm");
    }
  }

  async function send() {
    setSending(true);
    // Cancelling a Return is easy, so the page shows it as requested straight away and rolls back if refused.
    onSending();
    const result = await submitReturn({
      orderId, orderLineIds: lineIds, reason: reason as ReturnReason, note: note.trim(), lotCodes, expiryDate,
      preferredResolution: "refund", photos, video,
      ...(asksForRefundDestination ? { refundDestination: { ...destination, confirmed: destinationConfirmed } } : {}),
    });
    setSending(false);
    if (result.ok) {
      onRequested(result.number);
      return;
    }
    setMessage(result.message);
    setStep("form");
    onFailed(result.message);
  }

  const selected = lines.filter((line) => lineIds.includes(line.id));

  return (
    <Dialog onOpenChange={(next) => !sending && onOpenChange(next)} open={open}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-xl flex-col gap-0 overflow-hidden p-0 sm:p-0">
        {step === "confirm" ? (
          <div className="flex min-h-0 flex-col gap-6 overflow-y-auto p-8 text-center sm:p-12">
            <DialogTitle className="font-serif text-3xl leading-tight text-primary">Send this refund request?</DialogTitle>
            <DialogDescription className="leading-7 text-on-surface-variant">
              You are asking for a refund on {selected.map((line) => `${line.productName} (${line.sizeLabel})`).join(", ")}
              . We will review it and email you.
            </DialogDescription>
            {asksForRefundDestination ? (
              <dl className="flex flex-col gap-1 border border-line p-4 text-left text-sm text-ink" aria-label="Refund destination">
                <dt className="text-xs text-muted">Your refund goes to</dt>
                <dd>{refundMethodLabels[destination.method as RefundMethod]}{destination.method === "bank-transfer" ? ` · ${destination.bankName.trim()}` : ""}</dd>
                <dd>{destination.accountName.trim()}</dd>
                <dd>{destination.accountNumber.replace(/[\s-]/g, "")}</dd>
              </dl>
            ) : null}
            {message ? <p className={errorClass} role="alert">{message}</p> : null}
            <div className="flex flex-col-reverse justify-center gap-3 sm:flex-row">
              <Button disabled={sending} onClick={() => setStep("form")} size="lg" type="button" variant="outline">Go back</Button>
              <Button loading={sending} onClick={send} size="lg" type="button">{sending ? "Sending…" : "Yes, send request"}</Button>
            </div>
          </div>
        ) : (
          <form
            className="flex min-h-0 flex-1 flex-col"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              review();
            }}
          >
            <div className="flex flex-col gap-1 border-b border-line p-6 pr-12 sm:px-10">
              <DialogTitle className="font-serif text-2xl leading-tight text-primary">Request a refund</DialogTitle>
              <DialogDescription className="text-sm text-on-surface-variant">
                We refund damaged, defective or spoiled products, subject to verification.
                Send clear photos and a video of the product that show its lot code and expiry date, for our QA check.
                Damage caused by Lalamove, Grab or J&amp;T after a proper handover is not covered, but we will help you raise it with them.
              </DialogDescription>
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-6 pb-10 sm:px-10 [&>*]:shrink-0">
              {message ? <p className={errorClass} role="alert">{message}</p> : null}

              <fieldset className="flex flex-col gap-3">
                <legend className={labelClass}>Items to refund<Req /></legend>
                <p className="text-xs text-muted">Each item is returned whole, in the quantity you bought.</p>
                {lines.map((line) => (
                  <div className="flex flex-col gap-2" key={line.id}>
                    <label className="flex items-center gap-3 text-sm text-ink">
                      <input
                        checked={lineIds.includes(line.id)}
                        className="size-4 accent-primary"
                        disabled={!line.returnable}
                        onChange={() => toggleLine(line.id)}
                        type="checkbox"
                      />
                      <span className="flex-1">
                        {line.productName} · {line.sizeLabel} × {line.quantity}
                        {line.returnable ? null : <span className="block text-xs text-muted">Already in a refund request</span>}
                      </span>
                      <span className="text-muted">{formatPeso(line.priceInCentavos * line.quantity)}</span>
                    </label>
                    {lineIds.includes(line.id) ? (
                      <div className="ml-7 flex flex-col gap-1">
                        <label className="text-xs font-medium text-ink" htmlFor={`return-${orderId}-lot-${line.id}`}>Lot code<Req /></label>
                        <input aria-describedby={`return-${orderId}-lot-hint`} aria-invalid={lotProblems.includes(line.id)} aria-required="true"
                          className={fieldClass} id={`return-${orderId}-lot-${line.id}`} maxLength={60} placeholder="e.g. UBE-261205-02"
                          onChange={(event) => setLotCodes((current) => ({ ...current, [line.id]: lotCodeCharacters(event.target.value) }))}
                          value={lotCodes[line.id] ?? ""} />
                        <CharacterCount length={(lotCodes[line.id] ?? "").length} max={60} />
                      </div>
                    ) : null}
                  </div>
                ))}
                {lineIds.length > 0 ? <p className={hintClass} id={`return-${orderId}-lot-hint`}>The lot code is printed on each product&apos;s label, near the expiry date.</p> : null}
                {shown.orderLineIds ? <p className={errorClass} role="alert">{shown.orderLineIds}</p> : null}
                {shown.lotCodes ? <p className={errorClass} role="alert">{shown.lotCodes}</p> : null}
              </fieldset>

              <div className="flex flex-col gap-2">
                <label className={labelClass} htmlFor={`return-${orderId}-reason`}>Reason<Req /></label>
                <select
                  aria-invalid={Boolean(shown.reason)}
                  aria-required="true"
                  className={fieldClass}
                  id={`return-${orderId}-reason`}
                  onChange={(event) => setReason(event.target.value as ReturnReason | "")}
                  value={reason}
                >
                  <option value="">Choose a reason</option>
                  {returnReasons.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                </select>
                {shown.reason ? <p className={errorClass} role="alert">{shown.reason}</p> : null}
              </div>

              <div className="flex flex-col gap-2">
                <label className={labelClass} htmlFor={`return-${orderId}-note`}>Note (optional)</label>
                <textarea
                  className={`${fieldClass} min-h-24`}
                  id={`return-${orderId}-note`}
                  maxLength={2_000}
                  onChange={(event) => setNote(event.target.value)}
                  value={note}
                />
                <CharacterCount length={note.length} max={2_000} />
                {shown.note ? <p className={errorClass} role="alert">{shown.note}</p> : null}
              </div>

              <div className="flex flex-col gap-2">
                <label className={labelClass} htmlFor={`return-${orderId}-photos`}>Photos<Req /></label>
                <UploadBox hint="1 to 3 · JPG or PNG, up to 5 MB each" title={photos.length ? "Add more photos" : "Add photos"}>
                  <input
                    accept="image/jpeg,image/png"
                    aria-invalid={Boolean(shown.photos)}
                    aria-required="true"
                    className="absolute inset-0 size-full cursor-pointer opacity-0"
                    id={`return-${orderId}-photos`}
                    multiple
                    onChange={addPhotos}
                    type="file"
                  />
                </UploadBox>
                <FileList files={photos} icon="photo" onRemove={(index) => setPhotos((current) => current.filter((_, i) => i !== index))} />
                {shown.photos ? <p className={errorClass} role="alert">{shown.photos}</p> : null}
              </div>

              <div className="flex flex-col gap-2">
                <label className={labelClass} htmlFor={`return-${orderId}-video`}>Video<Req /></label>
                <UploadBox hint="MP4 or MOV, up to 25 MB · show the product and the label with its lot code and expiry date" title={video ? "Replace video" : "Add a video"}>
                  <input
                    accept="video/mp4,video/quicktime"
                    aria-invalid={Boolean(shown.video)}
                    aria-required="true"
                    className="absolute inset-0 size-full cursor-pointer opacity-0"
                    id={`return-${orderId}-video`}
                    onChange={(event) => {
                      setVideo(event.target.files?.[0] ?? null);
                      event.target.value = "";
                    }}
                    type="file"
                  />
                </UploadBox>
                <FileList files={video ? [video] : []} icon="video" onRemove={() => setVideo(null)} />
                {shown.video ? <p className={errorClass} role="alert">{shown.video}</p> : null}
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-2">
                  <label className={labelClass} htmlFor={`return-${orderId}-expiry`}>Expiry date<Req /></label>
                  <input aria-describedby={`return-${orderId}-expiry-hint`} aria-invalid={Boolean(shown.expiryDate)} aria-required="true" className={fieldClass}
                    id={`return-${orderId}-expiry`} min={manilaToday()} onChange={(event) => { const today = manilaToday(); setExpiryDate(event.target.value && event.target.value < today ? today : event.target.value); }} type="date" value={expiryDate} />
                  <p className={hintClass} id={`return-${orderId}-expiry-hint`}>As printed on the product label.</p>
                  {shown.expiryDate ? <p className={errorClass} role="alert">{shown.expiryDate}</p> : null}
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <p className={labelClass}>{refundLabel(paymentMethod, lines.filter((line) => lineIds.includes(line.id)))}</p>
                {refundMethodLabel(paymentMethod) ? (
                  <p className="text-xs text-muted">Once approved, the refund goes back through your {refundMethodLabel(paymentMethod)} payment.</p>
                ) : null}
                <p className="text-xs text-muted">We refund returns; we do not send replacements. Want a new one instead? Place a new Order.</p>
              </div>

              {asksForRefundDestination ? (
                <fieldset className="flex flex-col gap-4 border border-line p-4">
                  <legend className={`${labelClass} px-1`}>Where should we send your refund?</legend>
                  <p className="text-xs text-muted">
                    Enter the account that is yours. This is never taken from your payment proof. We only use it for this refund.
                    {savedRefundDestination ? " We filled in the details you confirmed last time; check them." : ""}
                  </p>
                  <div className="flex flex-col gap-2">
                    <label className={labelClass} htmlFor={`return-${orderId}-refund-method`}>Refund method<Req /></label>
                    <select
                      aria-invalid={showErrors && Boolean(destinationErrors.method)}
                      aria-required="true"
                      className={fieldClass}
                      id={`return-${orderId}-refund-method`}
                      onChange={(event) => { setDestination((current) => ({ ...current, method: event.target.value as RefundMethod | "" })); setDestinationConfirmed(false); }}
                      value={destination.method}
                    >
                      <option value="">Choose a method</option>
                      {refundMethods.map((value) => <option key={value} value={value}>{refundMethodLabels[value]}</option>)}
                    </select>
                    {showErrors && destinationErrors.method ? <p className={errorClass} role="alert">{destinationErrors.method}</p> : null}
                  </div>
                  {destination.method === "bank-transfer" ? (
                    <div className="flex flex-col gap-2">
                      <label className={labelClass} htmlFor={`return-${orderId}-refund-bank`}>Bank name<Req /></label>
                      <input aria-invalid={showErrors && Boolean(destinationErrors.bankName)} aria-required="true" className={fieldClass} id={`return-${orderId}-refund-bank`} maxLength={100}
                        onChange={(event) => { setDestination((current) => ({ ...current, bankName: bankNameCharacters(event.target.value) })); setDestinationConfirmed(false); }}
                        value={destination.bankName} />
                      <CharacterCount length={destination.bankName.length} max={100} />
                      {showErrors && destinationErrors.bankName ? <p className={errorClass} role="alert">{destinationErrors.bankName}</p> : null}
                    </div>
                  ) : null}
                  <div className="flex flex-col gap-2">
                    <label className={labelClass} htmlFor={`return-${orderId}-refund-name`}>Account name<Req /></label>
                    <input aria-invalid={showErrors && Boolean(destinationErrors.accountName)} aria-required="true" autoComplete="name" className={fieldClass} id={`return-${orderId}-refund-name`} maxLength={100}
                      onChange={(event) => { setDestination((current) => ({ ...current, accountName: nameCharacters(event.target.value) })); setDestinationConfirmed(false); }}
                      value={destination.accountName} />
                    <CharacterCount length={destination.accountName.length} max={100} />
                    {showErrors && destinationErrors.accountName ? <p className={errorClass} role="alert">{destinationErrors.accountName}</p> : null}
                  </div>
                  <div className="flex flex-col gap-2">
                    <label className={labelClass} htmlFor={`return-${orderId}-refund-number`}>Account number<Req /></label>
                    <input aria-invalid={showErrors && Boolean(destinationErrors.accountNumber)} aria-required="true" autoComplete="off" className={fieldClass} id={`return-${orderId}-refund-number`} inputMode="numeric" maxLength={accountNumberMax}
                      onChange={(event) => { const accountNumber = digitsOnly(event.target.value).slice(0, accountNumberMax); setDestination((current) => ({ ...current, accountNumber })); setDestinationConfirmed(false); }}
                      value={destination.accountNumber} />
                    <CharacterCount length={destination.accountNumber.length} max={accountNumberMax} />
                    {showErrors && destinationErrors.accountNumber ? <p className={errorClass} role="alert">{destinationErrors.accountNumber}</p> : null}
                  </div>
                  <label className="flex items-start gap-3 text-sm text-ink">
                    <input checked={destinationConfirmed} className="mt-0.5 size-4 accent-primary"
                      onChange={(event) => setDestinationConfirmed(event.target.checked)} type="checkbox" />
                    <span>I confirm these refund details are mine and correct. We cannot send a refund to the wrong account.</span>
                  </label>
                  {showErrors && confirmError ? <p className={errorClass} role="alert">{confirmError}</p> : null}
                </fieldset>
              ) : null}
            </div>

            <div className="flex flex-col gap-3 border-t border-line p-6 sm:px-10">
              {complete ? null : (
                <p className="text-sm tracking-[0.35px] text-muted" data-testid="return-still-needed" id={`return-${orderId}-still-needed`}>
                  Still needed: {stillNeeded.join(" ")}
                </p>
              )}
              <div className="flex flex-col-reverse justify-end gap-3 sm:flex-row">
                <Button onClick={() => onOpenChange(false)} size="lg" type="button" variant="outline">Cancel</Button>
                <Button aria-describedby={complete ? undefined : `return-${orderId}-still-needed`} disabled={!complete} size="lg" type="submit">Review request</Button>
              </div>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

const paidWithLabels: Record<string, string> = { qrph: "QR Ph", gcash: "GCash", maya: "Maya", "bank-transfer": "bank account" };
const refundMethodLabel = (method: string) => paidWithLabels[method];

/** "Refund to GCash · ₱219": the way the Customer paid and the amount for the items chosen so far. */
function refundLabel(method: string, chosen: ReturnOfferLine[]) {
  const where = refundMethodLabel(method);
  const amount = chosen.length ? ` · ${formatPeso(chosen.reduce((sum, line) => sum + line.priceInCentavos * line.quantity, 0))}` : "";
  return where ? `Refund to ${where}${amount}` : "Refund";
}

/** The red asterisk on a required field. Hidden from screen readers, which hear the input's aria-required instead. */
function Req() {
  return <span aria-hidden className="ml-0.5 text-red-700">*</span>;
}

/** A dashed drop box; the file input passed in covers it, so a click or a drop anywhere on it picks files. */
function UploadBox({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <div className="relative flex items-center gap-4 border border-dashed border-primary bg-lavender-soft px-6 py-5 focus-within:ring-2 focus-within:ring-ring">
      <Upload aria-hidden className="size-5 shrink-0 text-primary" strokeWidth={1.5} />
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm font-medium tracking-[0.35px] text-primary">{title}</span>
        <span className="text-xs tracking-[0.35px] text-muted">{hint}</span>
      </div>
      {children}
    </div>
  );
}

function fileSize(bytes: number) {
  return bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function FileList({ files, icon, onRemove }: { files: File[]; icon: "photo" | "video"; onRemove: (index: number) => void }) {
  if (files.length === 0) return null;
  const Icon = icon === "photo" ? FileImage : FileVideo;
  return (
    <ul className="flex flex-col gap-2">
      {files.map((file, index) => (
        <li className="flex items-center gap-3 border border-line bg-white px-3 py-2 text-sm text-ink" key={`${file.name}-${index}`}>
          <Icon aria-hidden className="size-4 shrink-0 text-primary" strokeWidth={1.5} />
          <span className="min-w-0 flex-1 truncate">{file.name}</span>
          <span className="shrink-0 text-xs text-muted">{fileSize(file.size)}</span>
          <button aria-label={`Remove ${file.name}`} className="shrink-0 px-1 text-xs font-medium text-primary underline underline-offset-2" onClick={() => onRemove(index)} type="button">
            Remove
          </button>
        </li>
      ))}
    </ul>
  );
}
