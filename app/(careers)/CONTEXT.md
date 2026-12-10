# Careers

Where people apply for a job at Bren Raphael's. This context covers how people become Applicants, prove they own their email, build an Applicant profile, browse open Job Postings, and submit, track, and withdraw job Applications. It lives inside this same app (see [Context Map](../../CONTEXT-MAP.md)) but shares no data, accounts, or vocabulary with the Storefront context — a Customer and an Applicant are unrelated identities, even for the same person, and each has its own dedicated Neon project and Neon Auth instance (see [ADR-0006](../../docs/adr/0006-applicant-identity-lives-on-its-own-neon-project.md)).

HR-ATS is the Recruitment and Hiring Module of HRMS, a separate application that owns Job Postings and the Application lifecycle from submission onward. Careers owns Applicant identity, profiles and submissions. See [ADR-0009](../../docs/adr/0009-hrms-writes-job-postings-to-the-shared-careers-database.md) for the shared-database relationship and [ADR-0005](../../docs/adr/0005-careers-and-hr-ats-integrate-over-api-webhook.md) for Application delivery and status updates.

## Language

**Applicant**:
A person applying for a job, identified by their email address. Unrelated to Customer, even for the same person.
_Avoid_: User, candidate, account

**Verified** (Applicant):
An Applicant whose email address is proven to be theirs by confirming a message sent to it. Required before applying; not required to browse Job Postings.
_Avoid_: Confirmed, activated

**Current Employee** (Applicant):
An Applicant whose email belongs to someone who works at Bren Raphael's now, ignoring case: an active Portal user (Staff with a Portal account that is not Deleted or cut off), or an HRMS Employee who is Onboarding, Probationary or Regular, matched on their personal email or the work email of their live Portal account request. They can sign in and browse Job Postings, but cannot apply: the Apply card and Apply page say so and offer **Go to Portal** (the Portal's sign-in page), and the server refuses a submission. Once the Employee is Resigned, Terminated or AWOL they can apply again. See [ADR-0012](../../docs/adr/0012-careers-blocks-current-employees-from-applying.md).
_Avoid_: Staff, internal applicant

**Applicant profile**:
An Applicant's standing personal info, education, work history, skills, and Documents, built up over time and reused across Applications. Must be complete, along with a Job Posting's required Documents, before an Application can be submitted.
_Avoid_: Resume, CV (a resume is one Document within the profile, not the profile itself)

**Résumé suggestions** (Applicant profile):
Once the profile is saved and a résumé (PDF, JPG or PNG) is uploaded, the profile shows **Suggest from my résumé** with a consent line (the résumé text goes to an AI provider only to suggest these fields and is not kept beyond the file). Careers asks HRMS, which owns the AI call and every limit, through the server-side gateway `lib/careers/resume-suggestions.ts` (`POST {HRMS_URL}/api/careers/resume-prefill`, same `HRMS_URL` and `CAREERS_CALLER_KEY` as the offer replies; Careers never calls the AI provider or holds its key). Suggested work history and education appear as editable entries tagged "Suggested from your résumé" in the existing sections; suggested skills and certifications join the existing Skills list. Anything the Applicant already filled is never overwritten, a suggestion that repeats one of theirs is left out, and name, email, mobile and birthday are never touched. Each suggested value is checked by the profile's own validators and dropped, not repaired, if it fails (`lib/careers/resume-merge.ts`). Nothing is saved until the existing Save; **Discard suggestions** removes them all. If HRMS is slow, unreachable, off or over a limit the form stays manual with one plain line. Advisory only (ADR-0006): nothing is scored, ranked or screened from them, and the résumé text and the AI reply are never logged.
_Avoid_: Autofill, résumé parsing (it suggests; the Applicant decides)

**Location** (Applicant profile):
The city and province an Applicant says they are from, chosen from the list of Philippine cities rather than typed. Distinct from a Job Posting's location, which HRMS writes and which Applicants can only filter by.
_Avoid_: Address, hometown

**Document**:
A file — resume, transcript, government ID, or whatever a Job Posting requires — an Applicant attaches to their profile, kept in the company's file-storage service.
_Avoid_: Attachment, upload

**Job Posting**:
A role authored and owned by HRMS. May be Draft, Open, Closed or Filled; only Open roles whose deadline has not passed are available to Applicants. Carries the required Documents and screening criteria an Applicant must satisfy to apply.
_Avoid_: Job, listing, vacancy

**Application**:
An Applicant's submission for one Job Posting: a snapshot of their profile, taken at submission, plus a Reference number. Only one Application per Applicant per Job Posting is allowed.
_Avoid_: Submission (as a noun for the record), candidacy

**Reference number**:
The identifier this app assigns an Application the instant it's submitted, sent in the confirmation email and adopted by HR-ATS as that record's own identifier. Permanent — HR-ATS never replaces it with an identifier of its own.
_Avoid_: Tracking number, application ID

**Frozen** (Application):
The point where an Application's profile snapshot stops following the Applicant's live profile — triggered by HR-ATS marking any Application status past `Received`, or the Job Posting's deadline passing, whichever happens first. Both the Application's creation and last-edit timestamps are recorded. Before this point, editing the profile updates the Application; after it, edits only affect future Applications.
_Avoid_: Locked, finalized

**Application status**:
Where an Application stands in HR-ATS's workflow — from `Received` through screening, exams, interviews, evaluation, offers, and hiring — mirrored here read-only via webhook. This app has no UI for acting on any status past `Received`, only for displaying it.
_Avoid_: Application state

**Interview** (Application):
An invitation HR-ATS may attach to an Application at the Interview status: when, where (online or in person), meeting link or address, and interviewer. Careers only displays it; any value HR-ATS hasn't supplied reads "To be confirmed". The Applicant can ask for a new time (a request for a preferred day and time plus an optional note, never a booking; one per Interview and none within 24 hours of it, enforced by HR-ATS). It is built but switched off by the same `CAREERS_OFFER_REPLIES_ENABLED` flag as the Offer replies: while off, "Need to reschedule?" is visible, disabled, and says "Coming soon. We'll email you the details.". Past days and years cannot be picked and the server rejects them. Requests go through the reschedule gateway (`lib/careers/interview-reschedule.ts`), which has only a stub for now.
_Avoid_: Meeting, appointment

**Withdraw**:
An Applicant ending their own Application before it reaches a final status (`Hired`, offer `Declined`/`Expired`, or `Rejected`). Allowed at any point — unlike editing the profile snapshot, which stops once the Application is Frozen.
_Avoid_: Cancel, retract

**Offer**:
The job offer HRMS makes for an Application, read from the shared database. It carries the complete terms: monthly pay, start date, employment type, schedule, probation, who they report to and the branch, plus a reply-by date. The Applicant sees nothing until HRMS sends it (a Draft is never read), and there is no offer letter file: the terms are the offer. By Offer status the card shows: Sent, the terms with Accept offer and Decline (a reply-by date that has passed is flagged, and a late reply still works); Accepted, "You accepted on <date>" with the terms and the document checklist; Declined, "You declined on <date>" with the terms and no checklist, and the Application reads "Offer declined" rather than "Not selected"; Hired, "Welcome aboard" with the terms and a read-only document checklist. The stepper stays on Offer until Hired, and a withdrawn Application shows no Offer. Accept offer and Decline each ask for a confirmation and then tell HRMS (ADR-0002 in the HRMS repo), which applies the rules, sends the confirmation email and notifies Staff; Careers never writes the Offer. A reply is final, and a refusal from HRMS is shown in its own words. They are switched off by the `CAREERS_OFFER_REPLIES_ENABLED` flag until `HRMS_URL` and `CAREERS_CALLER_KEY` are set; while it is off they are visible, disabled, and say "Coming soon. We'll email you the details." Replies go through the offer-reply gateway (`lib/careers/offer-reply.ts`).
_Avoid_: Contract, job offer letter (the letter is one part of the Offer)

**Requested document**:
A Pre-employment Document HRMS asked the Applicant for on an Offer, shown on the Application page from the time the Offer is Sent. Each row has its due date and its own Upload button; a Submitted one shows a check; a document HRMS did not request is hidden, and one HR requests again shows as Requested again. The browser sends the file to file-storage, then Careers tells HRMS the document type and file id through its endpoint (HRMS ADR-0002) — it never writes the shared tables. If HRMS fails, the row stays Requested with a "try again" message and the retry uploads a fresh file, replacing the orphaned one. The existing Document type and size rules apply in the browser and on the server (`lib/careers/offer-documents.ts`). Uses the same `HRMS_URL` and `CAREERS_CALLER_KEY` as the replies.
_Avoid_: Required document (that is what a Job Posting asks for at Application time)
