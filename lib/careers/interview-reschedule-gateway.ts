import type { InterviewRescheduleGateway } from "./interview-reschedule";

/** HRMS refused the request and said why in words an Applicant can read (too late, already asked, no interview). */
export class RescheduleRefusal extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "RescheduleRefusal";
  }
}

const REQUEST_TIMEOUT_MS = 8_000;

/**
 * The real gateway: `POST {HRMS_URL}/api/careers/interviews/reschedule-request` with the Careers caller key as a bearer token.
 * HRMS checks the Application belongs to the signed-in Applicant, and enforces one request per Interview and 24 hours' notice. Server-side only.
 */
export function createHrmsRescheduleGateway(options: { env?: Record<string, string | undefined>; fetch?: typeof fetch } = {}): InterviewRescheduleGateway {
  const env = options.env ?? process.env;
  const send = options.fetch ?? fetch;
  return {
    async request({ applicantId, referenceNumber, preferredAt, note }) {
      const base = env.HRMS_URL?.trim();
      const key = env.CAREERS_CALLER_KEY?.trim();
      if (!base || !key) throw new Error("HRMS is not configured for interview requests");
      const response = await send(`${base.replace(/\/$/, "")}/api/careers/interviews/reschedule-request`, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ applicantId, referenceNumber, preferredAt: preferredAt.toISOString(), note }),
        cache: "no-store",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (response.ok) return;
      const body = (await response.json().catch(() => null)) as { message?: unknown } | null;
      if ([400, 404, 409].includes(response.status) && typeof body?.message === "string") throw new RescheduleRefusal(body.message, response.status);
      throw new Error(`HRMS answered ${response.status}`);
    },
  };
}

export const hrmsInterviewRescheduleGateway = createHrmsRescheduleGateway();
