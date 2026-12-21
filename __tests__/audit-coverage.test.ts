import { describe, expect, it } from "vitest";
import { writeUnits } from "./audit-coverage-scan";

/**
 * fjdvm/epic-crms#841: every write Server Action and write route (POST/PUT/PATCH/DELETE, plus the cron GETs) must reach the
 * audit boundary (lib/audit/record.ts, or an injected `audit`) or sit on this reviewed list with a reason. Reasons start with
 * "creoms:" (a Staff action CREOMS records; one event per fact), "careers:" (HRMS owns Careers), "own-state:" (a person's
 * own cart, view or read state, not business data), "read-only:" (changes nothing) or "transport:" (moves something
 * already recorded elsewhere). A stale entry fails, so the list only shrinks.
 */
const exempt: Record<string, string> = {
  "app/(careers)/careers/(auth)/google/actions.ts#startApplicantGoogle": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(portal)/settings/actions.ts#deleteApplicantAccount": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(auth)/forgot-password/actions.ts#submitApplicantForgotPassword": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(auth)/reset-password/actions.ts#submitApplicantResetPassword": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(auth)/signin/actions.ts#submitApplicantSignIn": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(auth)/signup/actions.ts#submitApplicantSignUp": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(auth)/signup/actions.ts#resendApplicantSignUpVerification": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(portal)/[id]/apply/actions.ts#submitApplicationAction": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(portal)/applications/actions.ts#withdrawApplicationAction": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(portal)/applications/actions.ts#saveOfferDetailsAction": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(portal)/applications/actions.ts#acceptOfferAction": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(portal)/applications/actions.ts#declineOfferAction": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(portal)/applications/actions.ts#requestRescheduleAction": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(portal)/applications/actions.ts#prepareOfferDocumentUpload": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(portal)/applications/actions.ts#submitOfferDocumentUpload": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(portal)/verify-email/actions.ts#confirmApplicantEmail": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(portal)/verify-email/actions.ts#resendApplicantVerification": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(portal)/notifications/actions.ts#markApplicantNotificationRead": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(portal)/notifications/actions.ts#markAllApplicantNotificationsRead": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(portal)/notifications/actions.ts#applicantNotificationsLiveUrl": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(portal)/profile/actions.ts#submitApplicantProfile": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(portal)/profile/actions.ts#prepareApplicantDocumentUpload": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(portal)/profile/actions.ts#confirmApplicantDocumentUpload": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(portal)/profile/actions.ts#removeApplicantDocumentUpload": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(portal)/profile/actions.ts#openApplicantDocumentLink": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(portal)/profile/actions.ts#setApplicantJobAlerts": "careers: HRMS owns the Careers pages and their trail",
  "app/(careers)/careers/(portal)/profile/resume-suggest-action.ts#suggestFromResume": "careers: HRMS owns the Careers pages and their trail; this writes nothing here, and HRMS records each prefill in its usage log",
  "app/(careers)/careers/(portal)/profile/resume-scan-action.ts#prepareResumeUpload": "careers: HRMS owns the Careers pages and their trail; the file is the Applicant's own résumé and becomes their Document when the profile is saved",
  "app/(careers)/careers/(portal)/profile/resume-scan-action.ts#readUploadedResume": "careers: HRMS owns the Careers pages and their trail; the file is the Applicant's own résumé and becomes their Document when the profile is saved",
  "app/(careers)/careers/(portal)/profile/resume-scan-action.ts#discardPendingResume": "careers: HRMS owns the Careers pages and their trail; the file is the Applicant's own résumé and becomes their Document when the profile is saved",
  "app/(careers)/careers/actions.ts#signOutApplicantAction": "careers: HRMS owns the Careers pages and their trail",
  "app/api/webhooks/careers-neon-auth/route.ts#POST": "careers: HRMS owns the Careers pages and their trail",
  "app/api/webhooks/hr-ats/route.ts#POST": "careers: HRMS owns the Careers pages and their trail",
  "app/(auth)/(signed-out)/google/actions.ts#startGoogle": "transport: only opens Google's page; the sign-in or sign-up is recorded on the return trip (app/auth/google/callback/route.ts)",
  "app/(site)/(protected)/checkout/actions.ts#quoteCheckoutDelivery": "read-only: a delivery fee quote; nothing is saved",
  "app/(site)/(protected)/profile/notifications/actions.ts#notificationsLiveUrl": "read-only: returns a socket URL",
  "app/(site)/(protected)/profile/orders/actions.ts#ordersLiveUrl": "read-only: returns a socket URL",
  "app/(site)/(protected)/profile/orders/actions.ts#refundAccountPrefill": "read-only: the Customer's own saved refund account or contact number",
  "app/(site)/(protected)/support/actions.ts#ticketLiveUrl": "read-only: returns a socket URL",
  "app/(site)/storefront-live-actions.ts#storefrontLiveUrl": "read-only: returns a socket URL",
  "app/(site)/cart/actions.ts#getPersistedCart": "read-only: reads the Cart",
  "app/(site)/(protected)/profile/notifications/actions.ts#markNotificationRead": "own-state: the Customer's own unread flag",
  "app/(site)/(protected)/profile/notifications/actions.ts#markAllNotificationsRead": "own-state: the Customer's own unread flags",
  "app/(site)/cart/actions.ts#addSizeToCart": "own-state: cart edits are not logged (owner's decision, 2026-12-01)",
  "app/(site)/cart/actions.ts#updateCartLine": "own-state: cart edits are not logged (owner's decision, 2026-12-01)",
  "app/(site)/cart/actions.ts#removeCartLine": "own-state: cart edits are not logged (owner's decision, 2026-12-01)",
  "app/(site)/cart/actions.ts#mergeVisitorCart": "own-state: cart edits are not logged (owner's decision, 2026-12-01)",
  "app/api/assistant/messages/route.ts#POST": "own-state: the Customer's own chat with the Order assistant; sending it to the team is recorded",
  "app/api/assistant/handoff/route.ts#POST": "read-only: drafts the summary the Customer may send; sending it is recorded",
  "app/api/feedback/route.ts#POST": "transport: a site bug report filed as a GitHub issue, which is its own record",
  "app/api/webhooks/neon-auth/route.ts#POST": "transport: sends the verification or reset email whose request is already recorded",
  "app/api/internal/orders/[id]/cod-collection/route.ts#POST": "creoms: CREOMS records order.cod_collected",
  "app/api/internal/orders/[id]/lalamove/route.ts#POST": "creoms: CREOMS records the booking (order.dispatched)",
  "app/api/internal/ticket-auto-reply/route.ts#POST": "creoms: CREOMS records ticket.ai_auto_replied",
  "app/api/internal/price-sync/route.ts#POST": "creoms: CREOMS records product_price.changed",
  "app/api/internal/orders/[id]/refund-window/extend/route.ts#POST": "creoms: CREOMS records return.window_extended",
  "app/api/internal/returns/[id]/refund-destination/route.ts#POST": "creoms: CREOMS records return.refund_destination_changed",
  "app/api/internal/returns/[id]/status/route.ts#POST": "creoms: CREOMS records the Return decision (return.*)",
  "app/api/internal/returns/[id]/reopen/route.ts#POST": "creoms: CREOMS records return.reopened",
  "app/api/internal/returns/[id]/ims-write-off/route.ts#POST": "creoms: CREOMS records writeoff.sent_to_ims or writeoff.ims_failed; IMS records the Stock Write-Off",
  "app/api/internal/orders/[id]/ims-write-off/route.ts#POST": "creoms: CREOMS records writeoff.sent_to_ims or writeoff.ims_failed for the Order; IMS records the Stock Write-Off",
  "app/api/orders/[id]/cancellation/route.ts#POST": "read-only: refuses every Customer cancellation once an Order is To receive (2026-12-06); nothing is written",
};

const units = writeUnits();

describe("audit coverage of storefront writes", () => {
  it("scans the real source (guards the guard)", () => {
    expect(units.length).toBeGreaterThan(40);
    expect(units.find((u) => u.id === "app/(auth)/(signed-out)/signin/actions.ts#submitSignIn")?.audited).toBe(true);
  });

  it("has an Audit Event or a reviewed exemption for every write", () => {
    expect(units.filter((u) => !u.audited && !(u.id in exempt)).map((u) => u.id)).toEqual([]);
  });

  it("keeps the exemption list current", () => {
    const ids = new Set(units.map((u) => u.id));
    expect(Object.keys(exempt).filter((id) => !ids.has(id) || units.find((u) => u.id === id)?.audited)).toEqual([]);
    for (const [id, reason] of Object.entries(exempt)) expect(reason, id).toMatch(/^(creoms|careers|own-state|read-only|transport):/);
  });
});
