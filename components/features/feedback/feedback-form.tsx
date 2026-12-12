"use client";

import { useState, type FormEvent } from "react";

import { CharacterCount } from "@/components/ui/character-count";
import { Button } from "@/components/ui/button";
import { feedbackReportSchema, type FeedbackType } from "@/lib/feedback/report";
import { feedbackClientEnvironment } from "@/lib/feedback/client-environment";
import { trackedFetch } from "@/lib/loading-bar/store";
import { useFormReady } from "@/hooks/use-form-ready";

type Fields = {
  type: FeedbackType | "";
  title: string;
  description: string;
  stepsToReproduce: string;
  expectedResult: string;
  actualResult: string;
  honeypot: string;
};

const emptyFields: Fields = {
  type: "",
  title: "",
  description: "",
  stepsToReproduce: "",
  expectedResult: "",
  actualResult: "",
  honeypot: "",
};

const feedbackTypeOptions: { value: FeedbackType; label: string }[] = [
  { value: "bug", label: "Bug" },
  { value: "suggestion", label: "Suggestion" },
];

function FieldError({ message }: { message?: string }) {
  return message ? (
    <p className="mt-1 text-sm text-red-700">{message}</p>
  ) : null;
}

/** Lets a Customer report a problem or suggest an improvement without exposing the GitHub credential. */
export function FeedbackForm() {
  const [fields, setFields] = useState<Fields>(emptyFields);
  const [fieldErrors, setFieldErrors] = useState<
    Record<string, string[] | undefined>
  >({});
  const [message, setMessage] = useState<string>();
  const [rateLimited, setRateLimited] = useState(false);
  // Submit waits until the report passes the same rules the server uses.
  const [ready, readyRef] = useFormReady({
    extra: () => feedbackReportSchema.safeParse({ ...fields, environment: feedbackClientEnvironment() }).success,
  });
  const [submitting, setSubmitting] = useState(false);

  function update<Name extends keyof Fields>(name: Name, value: Fields[Name]) {
    setFields((current) => ({ ...current, [name]: value }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(undefined);
    setRateLimited(false);
    const parsed = feedbackReportSchema.safeParse({
      ...fields,
      environment: feedbackClientEnvironment(),
    });
    if (!parsed.success) {
      setFieldErrors(parsed.error.flatten().fieldErrors);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      const response = await trackedFetch("/api/feedback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const result: {
        message?: string;
        fieldErrors?: Record<string, string[] | undefined>;
        rateLimited?: boolean;
      } = await response.json();
      if (!response.ok) {
        if (result.fieldErrors) setFieldErrors(result.fieldErrors);
        setRateLimited(Boolean(result.rateLimited));
        setMessage(
          result.message ??
            "We couldn't submit your feedback. Please try again.",
        );
        return;
      }
      setFields(emptyFields);
      setMessage("Thank you — your feedback has been submitted.");
    } catch {
      setMessage("We couldn't submit your feedback. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <form onSubmit={submit} className="grid gap-4" ref={readyRef}>
        <div
          aria-hidden="true"
          className="absolute h-px w-px overflow-hidden whitespace-nowrap border-0 p-0 [clip:rect(0,0,0,0)]"
        >
          <label htmlFor="feedback-website">Website</label>
          <input
            id="feedback-website"
            name="website"
            type="text"
            tabIndex={-1}
            autoComplete="off"
            value={fields.honeypot}
            onChange={(event) => update("honeypot", event.target.value)}
          />
        </div>
        <fieldset className="grid gap-1.5">
          <legend className="text-sm font-semibold text-on-surface">
            Type
          </legend>
          <div className="mt-1.5 flex gap-2">
            {feedbackTypeOptions.map((option) => (
              <label
                key={option.value}
                className="flex h-11 flex-1 cursor-pointer items-center justify-center border border-input bg-white text-sm font-semibold has-[:checked]:border-primary has-[:checked]:bg-primary has-[:checked]:text-white has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
              >
                <input
                  type="radio"
                  name="feedback-type"
                  value={option.value}
                  checked={fields.type === option.value}
                  onChange={() => update("type", option.value)}
                  className="sr-only"
                />
                {option.label}
              </label>
            ))}
          </div>
          <FieldError message={fieldErrors.type?.[0]} />
        </fieldset>
        <label
          className="grid gap-1.5 text-sm font-semibold text-on-surface"
          htmlFor="feedback-title"
        >
          Title
          <input
            id="feedback-title"
            maxLength={120}
            value={fields.title}
            onChange={(event) => update("title", event.target.value)}
            className="h-11 border border-input bg-white px-3 text-base outline-none focus:ring-2 focus:ring-ring"
            aria-invalid={Boolean(fieldErrors.title)}
          />
          <FieldError message={fieldErrors.title?.[0]} />
        </label>
        <CharacterCount length={fields.title.length} max={120} />
        <label
          className="grid gap-1.5 text-sm font-semibold text-on-surface"
          htmlFor="feedback-description"
        >
          Description
          <textarea
            id="feedback-description"
            rows={5}
            maxLength={2_000}
            value={fields.description}
            onChange={(event) => update("description", event.target.value)}
            className="w-full border border-input bg-white px-3 py-2 text-base outline-none focus:ring-2 focus:ring-ring"
            aria-invalid={Boolean(fieldErrors.description)}
          />
          <FieldError message={fieldErrors.description?.[0]} />
        </label>
        <CharacterCount length={fields.description.length} max={2_000} />
        <label
          className="grid gap-1.5 text-sm font-semibold text-on-surface"
          htmlFor="feedback-steps"
        >
          Steps to reproduce (optional)
          <textarea
            id="feedback-steps"
            rows={3}
            maxLength={2_000}
            value={fields.stepsToReproduce}
            onChange={(event) => update("stepsToReproduce", event.target.value)}
            className="w-full border border-input bg-white px-3 py-2 text-base outline-none focus:ring-2 focus:ring-ring"
            aria-invalid={Boolean(fieldErrors.stepsToReproduce)}
          />
          <FieldError message={fieldErrors.stepsToReproduce?.[0]} />
        </label>
        <CharacterCount length={fields.stepsToReproduce.length} max={2_000} />
        <label
          className="grid gap-1.5 text-sm font-semibold text-on-surface"
          htmlFor="feedback-expected"
        >
          Expected result (optional)
          <textarea
            id="feedback-expected"
            rows={3}
            maxLength={2_000}
            value={fields.expectedResult}
            onChange={(event) => update("expectedResult", event.target.value)}
            className="w-full border border-input bg-white px-3 py-2 text-base outline-none focus:ring-2 focus:ring-ring"
            aria-invalid={Boolean(fieldErrors.expectedResult)}
          />
          <FieldError message={fieldErrors.expectedResult?.[0]} />
        </label>
        <CharacterCount length={fields.expectedResult.length} max={2_000} />
        <label
          className="grid gap-1.5 text-sm font-semibold text-on-surface"
          htmlFor="feedback-actual"
        >
          Actual result (optional)
          <textarea
            id="feedback-actual"
            rows={3}
            maxLength={2_000}
            value={fields.actualResult}
            onChange={(event) => update("actualResult", event.target.value)}
            className="w-full border border-input bg-white px-3 py-2 text-base outline-none focus:ring-2 focus:ring-ring"
            aria-invalid={Boolean(fieldErrors.actualResult)}
          />
          <FieldError message={fieldErrors.actualResult?.[0]} />
        </label>
        <CharacterCount length={fields.actualResult.length} max={2_000} />
        {message && (
          <p
            role="status"
            className={`text-sm ${rateLimited ? "font-semibold text-amber-700" : "text-on-surface-variant"}`}
          >
            {message}
          </p>
        )}
        <Button
          type="submit"
          disabled={!ready}
          loading={submitting}
          className="justify-self-end"
        >
          {submitting ? "Submitting…" : "Submit feedback"}
        </Button>
      </form>
    </>
  );
}
