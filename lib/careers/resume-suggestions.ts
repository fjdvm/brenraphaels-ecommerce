/**
 * What HRMS suggests from an Applicant's résumé (HRMS `POST /api/careers/resume-prefill`, ADR-0002). Advisory only (ADR-0006):
 * nothing here is scored, ranked or screened. Dates are `YYYY-MM`, or `YYYY` alone.
 */
export type WorkSuggestion = { employer: string; jobTitle: string; started: string; ended: string | null; description: string | null };
export type EducationSuggestion = { school: string; qualification: string; fieldOfStudy: string | null; started: string | null; completed: string | null };
export type ResumeSuggestions = { summary: string | null; workHistory: WorkSuggestion[]; education: EducationSuggestion[]; skills: string[]; certifications: string[] };

export const hasSuggestions = (s: ResumeSuggestions) => (s.summary ? 1 : 0) + s.workHistory.length + s.education.length + s.skills.length + s.certifications.length > 0;

/** Careers' only way to ask for suggestions. The real one calls HRMS; Careers never calls the AI provider and never holds its key. */
export type ResumeSuggestionGateway = { suggest(input: { applicantId: string; fileId: string }): Promise<ResumeSuggestions> };

const REQUEST_TIMEOUT_MS = 30_000; // The AI call is slow; past this the form simply stays manual.

const text = (value: unknown) => (typeof value === "string" ? value : null);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" ? (value as Record<string, unknown>) : {});

/** Reads HRMS's reply into the fixed shape. Only the four fixed lists are read; an entry missing a required string is skipped. */
export function parseSuggestions(body: unknown): ResumeSuggestions {
  const root = record(record(body).suggestions);
  const entries = <T,>(value: unknown, one: (raw: Record<string, unknown>) => T | null) => list(value).flatMap((raw) => one(record(raw)) ?? []);
  return {
    summary: text(root.summary)?.trim() || null,
    workHistory: entries(root.workHistory, (r) => {
      const [employer, jobTitle, started] = [text(r.employer), text(r.jobTitle), text(r.started)];
      return employer && jobTitle && started ? { employer, jobTitle, started, ended: text(r.ended), description: text(r.description) } : null;
    }),
    education: entries(root.education, (r) => {
      const [school, qualification] = [text(r.school), text(r.qualification)];
      return school && qualification ? { school, qualification, fieldOfStudy: text(r.fieldOfStudy), started: text(r.started), completed: text(r.completed) } : null;
    }),
    skills: list(root.skills).flatMap((item) => text(item) ?? []),
    certifications: list(root.certifications).flatMap((item) => text(item) ?? []),
  };
}

/**
 * The real gateway: `POST {HRMS_URL}/api/careers/resume-prefill` with the Careers caller key as a bearer token, sending the signed-in
 * Applicant id and the résumé's file id. HRMS checks the file is theirs and applies every limit. Server-side only. Any failure throws
 * with a message that holds no résumé text or reply: the caller shows the quiet fallback.
 */
export function createHrmsResumeSuggestionGateway(options: { env?: Record<string, string | undefined>; fetch?: typeof fetch } = {}): ResumeSuggestionGateway {
  const env = options.env ?? process.env;
  const send = options.fetch ?? fetch;
  return {
    async suggest({ applicantId, fileId }) {
      const base = env.HRMS_URL?.trim();
      const key = env.CAREERS_CALLER_KEY?.trim();
      if (!base || !key) throw new Error("HRMS is not configured for résumé suggestions");
      const response = await send(`${base.replace(/\/$/, "")}/api/careers/resume-prefill`, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ applicantId, fileId }),
        cache: "no-store",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`HRMS answered ${response.status}`);
      return parseSuggestions(await response.json().catch(() => null));
    },
  };
}
