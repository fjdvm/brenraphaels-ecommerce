# Xendit Refunds (storefront, slice 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build one refund engine on the storefront. Every refund (for a cancellation, a dispatched cancellation or a return) is recorded in `order_refunds`. Xendit sends the money: its Refund API for e-wallet payments, and Payouts for everything else. Xendit's webhooks settle the refund. CREOMS issues, retries, records and lists refunds through internal routes.

**Architecture:**
- `lib/refunds/` holds the pure parts: picking how the money goes back, mapping the payout channel, and the status changes. It also holds a store over Drizzle, and `issueRefund`, which ties the store to the Xendit client.
- The internal routes reuse the CREOMS credential pattern, with a new `refunds` scope.
- A new webhook route handles `refund.*` and `payout.*` events. Like the invoice webhook, it reads the refund back from Xendit before trusting it.

**Tech Stack:** Next.js 16 route handlers, Drizzle on Postgres (Neon), Vitest with PGlite (`__tests__/helpers/test-database.ts`), and the Xendit REST API.

**Spec:** `../creoms/docs/superpowers/specs/2026-11-30-refunds-and-returns-design.md`. This plan is sections 1 and 6 (storefront parts). Later plans cover slices 2–4.

## Global Constraints
- **Never more than once.** Money is sent at most once per (`source`, `source_id`): a unique index, plus Xendit's `Idempotency-key` set to the refund id.
- **Account numbers are never stored.** `order_refunds` keeps only `destination_method` and `destination_masked` (use `maskAccountNumber` from `lib/returns/refund-destination.ts`). The full number is read from `customer_refund_destinations` when the payout is sent and is never logged.
- **Webhooks prove themselves twice.** They are checked with `verifyCallbackToken`, then read back from Xendit. The body is never trusted for status or amount. Answer 200 for anything handled or ignored on purpose.
- **Amounts are integer centavos** in the database. Xendit takes and returns pesos; convert with `toCentavos` and `/100`, as `lib/payments/xendit.ts` does.
- **No polling.** Refunds settle only by webhook, or when a person presses Retry.
- **CREOMS calls these routes only after a Manager approves.** This repo takes `approvedByName` as given. Permission checks stay in CREOMS.
- **Customer-facing copy:** "₱X is on its way back to your GCash / Maya / bank account." and "Your refund of ₱X has been sent."
- **Before every push:** `npx next typegen`, `npx tsc --noEmit` and `npm test` all pass.

## Review Focus
1. **An Order paid through a "bank-transfer" invoice may have been paid with an e-wallet.** With no channel restriction, the Customer can pay with GCash. The rail must follow the invoice's actual `payment_channel`, not `orders.payment_method`. (Test in Task 2.)
2. **A webhook for a refund we don't know** (Xendit's "Test and save" sample, or another system's refund) is ignored with 200 and never throws. (Test in Task 5.)
3. **Repeated webhooks.** A `succeeded` webhook delivered twice, or after a `failed` one, does not re-send the receipt or move the refund backwards. The order of states is `pending` → `succeeded` or `failed`; `failed` → `pending` happens only on retry. (Test in Task 3.)
4. **Xendit refuses at creation.** If Xendit refuses (a 400, a balance too low, or past the refund window), the row is saved as `failed` with Xendit's message. It is not lost, and the route answers 200 with that status, not 500. (Test in Task 4.)
5. **A Customer with no saved destination** gets a `waiting-destination` row and one email. Saving a destination later sends exactly one payout. (Test in Task 4.)

---

## File Structure
| File | Responsibility |
|---|---|
| `lib/db/schema.ts` (modify) | the `orderRefunds` table |
| `drizzle/0073_order_refunds.sql` + meta (generated) | migration and read grant |
| `lib/payments/xendit.ts` (modify) | `createRefund`, `getRefund`, `createPayout`, `getPayout` |
| `lib/refunds/rail.ts` | `chooseRail`, `payoutChannelFor`: pure |
| `lib/refunds/status.ts` | `nextStatus`: pure state machine |
| `lib/refunds/store.ts` | Drizzle reads and writes for `order_refunds` |
| `lib/refunds/issue-refund.ts` | `issueRefund`, `retryRefund`, `sendWaitingRefunds`, `recordManualRefund`, `settleFromXendit` |
| `lib/email/refund-emails.ts` | the "on its way", "sent" and "tell us where" emails |
| `lib/orders/creoms-credential.ts` (modify) | `creomsRefundCredential` |
| `app/api/internal/refunds/route.ts` | POST issue, GET list |
| `app/api/internal/refunds/[id]/retry/route.ts` | POST retry |
| `app/api/internal/refunds/[id]/manual/route.ts` | POST record a manual refund |
| `app/api/webhooks/xendit/refunds/route.ts` | the `refund.*` and `payout.*` webhook |
| `app/api/refunds/[id]/destination/route.ts` + `app/(shop)/account/refunds/[id]/page.tsx` | Customer gives a destination for a waiting refund |

---

### Task 1: `order_refunds` table and migration

**Files:**
- Modify: `lib/db/schema.ts` (after `orderCancelRequests`, around line 760)
- Create: `drizzle/0073_order_refunds.sql` (from `npm run db:generate`; then append the grant)
- Test: `__tests__/order-refunds-schema.test.ts`

**Interfaces:**
- Produces: `orderRefunds` table, `RefundSource = "cancellation" | "dispatched-cancellation" | "return"`, `RefundRail = "xendit-refund" | "xendit-payout" | "manual"`, `RefundStatus = "waiting-destination" | "pending" | "succeeded" | "failed" | "manual-done"` (exported from `lib/db/schema.ts`).

Columns:
- `id` text pk (`ref_<uuid>`)
- `order_id` int → `orders.id`
- `customer_id` text → `customers.id`
- `source` text, `source_id` text
- `amount_in_centavos` int > 0
- `rail` text, `status` text
- `xendit_invoice_id` text null, `xendit_id` text null
- `destination_method` text null (gcash/maya/bank-transfer), `destination_masked` text null, `payout_channel` text null
- `failure_reason` text null, `retry_count` int not null default 0
- `approved_by_name` text not null
- `proof_file_id` text null, `manual_reference` text null
- `created_at`, `updated_at`, `settled_at`

Constraints:
- `uniqueIndex("order_refunds_source").on(source, sourceId)`
- `index("order_refunds_order").on(orderId)`
- `uniqueIndex("order_refunds_xendit").on(xenditId).where(xendit_id is not null)`
- check constraints for `source`, `rail`, `status` and `amount > 0`

- [ ] **Step 1: Write failing tests.**
  - `"inserts a refund and refuses a second one for the same source"` inserts an order and a customer the same way `__tests__/refund-record.test.ts` does. It inserts `{source:"cancellation", sourceId:"c1", amountInCentavos:35500, ...}`, then the same source again, and expects a unique-violation rejection.
  - `"refuses a zero amount and an unknown status"` expects rejections for `amountInCentavos: 0` and for `status: "done"`.
- [ ] **Step 2:** Run `npx vitest run __tests__/order-refunds-schema.test.ts`. Expected: FAIL, because `orderRefunds` is not exported.
- [ ] **Step 3:** Add the table, then run `npm run db:generate`. Rename the output to `0073_order_refunds.sql` and keep the journal in step. Append `GRANT SELECT ON order_refunds TO creoms_readonly;`, guarded the same way earlier grants are; `grep -rn creoms_readonly drizzle/` to copy the guard.
- [ ] **Step 4:** Run the test. Expected: PASS. (The PGlite snapshot rebuilds per run.)
- [ ] **Step 5:** Commit: `feat(refunds): order_refunds table`.

### Task 2: Xendit refund and payout calls, and choosing the rail

**Files:**
- Modify: `lib/payments/xendit.ts` (the returned client object, after `getBalance`)
- Create: `lib/refunds/rail.ts`
- Test: `__tests__/xendit-refunds-client.test.ts`, `__tests__/refund-rail.test.ts`

**Interfaces:**
- Produces, in `xendit.ts`:
  - `type XenditRefund = { id: string; referenceId: string; status: "PENDING" | "SUCCEEDED" | "FAILED"; amountInCentavos: number; failureCode: string | null }`
  - `type XenditPayout = { id: string; referenceId: string; status: "ACCEPTED" | "REQUESTED" | "SUCCEEDED" | "FAILED" | "CANCELLED" | "REVERSED"; amountInCentavos: number; failureCode: string | null }`
  - `createRefund({ refundId: string; invoiceId: string; amountInCentavos: number; reason: "CANCELLATION" | "REQUESTED_BY_CUSTOMER" }): Promise<XenditRefund>` sends `POST /refunds`, body `{ invoice_id, reference_id: refundId, amount: pesos, currency: "PHP", reason }` and header `Idempotency-key: refundId`.
  - `getRefund(id): Promise<XenditRefund>` sends `GET /refunds/{id}`.
  - `createPayout({ refundId; channelCode; accountName; accountNumber; amountInCentavos; description }): Promise<XenditPayout>` sends `POST /v2/payouts`, body `{ reference_id: refundId, channel_code, channel_properties: { account_holder_name, account_number }, amount: pesos, currency: "PHP", description }` and header `Idempotency-key: refundId`.
  - `getPayout(id)` sends `GET /v2/payouts/{id}`.
  - `call()` gains `extraHeaders`, which it already accepts.
- Produces, in `rail.ts`:
  - `EWALLET_CHANNELS = new Set(["GCASH","PAYMAYA","GRABPAY","SHOPEEPAY"])`
  - `chooseRail(input: { paidInvoice: { id: string; paymentChannel: string | null } | null; source: RefundSource }): { rail: "xendit-refund"; invoiceId: string } | { rail: "xendit-payout" }`
  - `payoutChannelFor(dest: { method: "gcash"|"maya"|"bank-transfer"; bankName: string | null }): string | null`, where gcash → `PH_GCASH` and maya → `PH_PAYMAYA`. A bank is looked up case-insensitively, ignoring spaces, in `BANK_CHANNELS`. An unknown bank returns `null`.
  - `BANK_CHANNELS: Record<string, string>`, filled in Step 3.

- [ ] **Step 1: Write failing tests.**
  - Client: stub `fetch` as `internal-xendit-transactions-route.test.ts` does. Assert that `createRefund` posts to `/refunds` with `amount: 355` for `35500`, with `Idempotency-key: "ref_1"` and `reference_id: "ref_1"`, and maps `{ id:"rfd_1", status:"PENDING", amount:355, failure_code:null }` to `{ id:"rfd_1", status:"PENDING", amountInCentavos:35500, failureCode:null }`. Make the same assertions for `createPayout` against `/v2/payouts` with `channel_properties.account_number`. A 400 `{message:"INSUFFICIENT_BALANCE"}` throws `XenditError` with that message.
  - Rail:
    - `chooseRail({paidInvoice:{id:"inv",paymentChannel:"GCASH"}, ...})` gives `{rail:"xendit-refund", invoiceId:"inv"}`.
    - `paymentChannel:"BPI"` gives `{rail:"xendit-payout"}`, and so does a `null` invoice (Cash on Delivery).
    - `payoutChannelFor({method:"maya",bankName:null})` gives `"PH_PAYMAYA"`.
    - `payoutChannelFor({method:"bank-transfer",bankName:" bdo "})` gives `"PH_BDO"`.
    - `bankName:"Bank of Nowhere"` gives `null`.
- [ ] **Step 2:** Run both tests. Expected: FAIL.
- [ ] **Step 3:** Implement the calls and `rail.ts`. Fill `BANK_CHANNELS` from Xendit's live list: `GET /payouts_channels?currency=PHP` with the test key in `.env`. Keep the common banks: BDO, BPI, Metrobank, Landbank, UnionBank, Security Bank, RCBC, PNB, China Bank, EastWest, PSBank and Chinatrust. Map each display name and each obvious short name to the channel code Xendit returns. Do not guess codes.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(refunds): Xendit refund and payout calls, rail choice`.

### Task 3: Status machine and store

**Files:**
- Create: `lib/refunds/status.ts`, `lib/refunds/store.ts`
- Test: `__tests__/refund-status.test.ts`, `__tests__/refund-store.test.ts`

**Interfaces:**
- `nextStatus(current: RefundStatus, event: "xendit-pending" | "xendit-succeeded" | "xendit-failed" | "retry" | "destination-saved" | "manual"): RefundStatus | null`. `null` means ignore. Allowed changes:
  - `waiting-destination` → `pending` (on `destination-saved`)
  - `pending` → `succeeded` or `failed`
  - `failed` → `pending` (on `retry`)
  - `failed` or `waiting-destination` → `manual-done`
  - Everything else is `null`, including `succeeded` → anything and `xendit-pending` on `pending`.
- `createRefundStore(db)`. Each write runs in one transaction, selecting the row `for update` first:
  - `insert(row): Promise<{ created: boolean; refund: Refund }>`: on a conflict over (`source`, `source_id`), return the existing row with `created: false`.
  - `byId(id)`, `byXenditId(xenditId)`
  - `waitingForCustomer(customerId): Promise<Refund[]>`
  - `apply(id, event, patch: Partial<{ xenditId; failureReason; proofFileId; manualReference; payoutChannel; destinationMethod; destinationMasked }>): Promise<{ changed: boolean; refund: Refund }>`. It uses `nextStatus`. When `changed` is false it leaves the row untouched. It sets `settledAt` on `succeeded` or `manual-done`.
  - `list({ from?: Date; to?: Date }): Promise<Refund[]>`, newest first.
- `type Refund = typeof orderRefunds.$inferSelect`.

- [ ] **Step 1: Write failing tests.**
  - `status`: a table test that covers every pair named above, plus `nextStatus("succeeded","xendit-failed") === null`.
  - `store` (PGlite):
    - Inserting twice gives `created: false` and the same id.
    - `apply(id,"xendit-succeeded")` twice gives `changed: true` then `changed: false`.
    - `apply` from `succeeded` with `"xendit-failed"` leaves the status `succeeded`.
    - `settledAt` is set exactly once.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(refunds): refund state machine and store`.

### Task 4: `issueRefund`, retry, destinations, manual, and the emails

**Files:**
- Create: `lib/refunds/issue-refund.ts`, `lib/email/refund-emails.ts`
- Test: `__tests__/issue-refund.test.ts`, `__tests__/refund-emails.test.ts`

**Interfaces:**
- Consumes: the Task 2 client and rail functions, and the Task 3 store.
- `type IssueInput = { orderId: number; source: RefundSource; sourceId: string; amountInCentavos: number; approvedByName: string; reason: "CANCELLATION" | "REQUESTED_BY_CUSTOMER" }`
- `issueRefund(deps: { db: Db; xendit: XenditClient | null; email: RefundMailer }, input: IssueInput): Promise<Refund>`. In order:
  1. Load the order. Reject if the amount is greater than what was paid (for an online payment, the invoice's `paid_amount_in_centavos`; for Cash on Delivery, the order total) minus the `succeeded`, `pending` and `manual-done` refunds already on the order. The error is `"The refund is more than what is left to refund on this Order."`.
  2. Find the Order's `PAID`/`SETTLED` row in `order_xendit_invoices`.
  3. Call `chooseRail`.
  4. Insert the row. If it already existed, return it unchanged: no second send.
  5. Send the money:
     - **`xendit-refund`:** call `createRefund`, then `apply("xendit-pending" or the mapped status, {xenditId})`.
     - **`xendit-payout`:**
       - Read `customer_refund_destinations` for the customer. If none, set `waiting-destination` and send the "tell us where" email.
       - If there is one but `payoutChannelFor` is `null`, set the status to `failed` with `failureReason: "Xendit can't send to <bank>. Refund this one manually."`.
       - Otherwise call `createPayout`.
     - **`xendit` is null** (not set up): set `failed` with `"Online payment is not set up."`.
     - **`XenditError`:** set `failed` with `error.message`. Never rethrow.
  6. When the status is `pending`, send the "on its way" email once, using `sendOnceAndRecord(orderId, "refund-started:<refundId>", …)`.
- `retryRefund(deps, refundId): Promise<Refund>` works only from `failed`. It increments `retry_count`, then sends again with `Idempotency-key` set to `<refundId>-r<retry_count>`.
- `sendWaitingRefunds(deps, customerId): Promise<Refund[]>` is called after the Customer saves a destination. It sends every `waiting-destination` refund for that customer.
- `recordManualRefund(deps, refundId, { proofFileId: string; reference: string; recordedByName: string }): Promise<Refund>` works only from `failed` or `waiting-destination`, and sets `manual-done`.
- `settleFromXendit(deps, kind: "refund" | "payout", xenditId: string): Promise<{ outcome: "succeeded" | "failed" | "pending" | "ignored"; refund?: Refund }>`. It reads the object back with `getRefund` or `getPayout`, maps the status, and applies it. On `succeeded` it sends the "sent" email once (`"refund-sent:<id>"`). A payout status of `REVERSED` or `CANCELLED` maps to `failed`.
- `RefundMailer = { started(refund, order, recipient); sent(refund, order, recipient); needDestination(refund, order, recipient, link) }`. The link is `${SITE_URL}/account/refunds/<id>`. Copy follows the Global Constraints; build on the layout in `lib/email/layout.ts` and the style of `return-refunded-email.ts`.

- [ ] **Step 1: Write failing tests** (PGlite, a stub `XenditClient` and a recording mailer):
  - `"GCash-paid Order: refunds against the invoice and emails once"`: one `createRefund` call with `invoiceId`; status `pending`; one `started` email; a second `issueRefund` returns the same id, with no extra call and no extra email.
  - `"bank-paid Order with a saved BDO destination: pays out to PH_BDO; the row keeps only the masked number"`: `destinationMasked` ends with the last 4 digits; the row holds no full number.
  - `"no destination: waiting-destination and one needDestination email; sendWaitingRefunds then sends exactly one payout"`
  - `"unknown bank: failed with the manual message"`
  - `"Xendit refuses: failed with Xendit's message, nothing thrown"`
  - `"refuses an amount over what is left to refund"`: a ₱355 order with ₱300 already refunded, then ₱100 more, rejects with the exact message.
  - `"retry from failed sends again; retry from pending is refused"`
  - `"manual record from failed sets manual-done with proof and reference"`
  - `"settleFromXendit: SUCCEEDED sends one 'sent' email even when delivered twice; REVERSED payout is failed"`
  - Emails: snapshot the subject and the first line of each of the three emails, with `₱355.00`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(refunds): issue, retry, destination and manual refunds`.

### Task 5: Webhook route

**Files:**
- Create: `app/api/webhooks/xendit/refunds/route.ts`
- Test: `__tests__/xendit-refund-webhook-route.test.ts`

**Interfaces:**
- `POST` with body `{ event: string; data: { id: string } }`:
  - `event` starting `refund.` → `settleFromXendit(…, "refund", data.id)`
  - `event` starting `payout.` → `settleFromXendit(…, "payout", data.id)`
  - anything else → `200 {ok:true, ignored:"event"}`
- An id that fails `/^[A-Za-z0-9_-]{6,80}$/`, or that no refund holds (`byXenditId` misses), → `200 {ok:true, ignored:"unknown refund"}`.
- A bad token → 401. Xendit not set up → 503. A read-back failure other than 404 → 503, so Xendit retries.
- On a status change, call `scheduleOrdersChanged()` (`lib/orders/staff-signal.ts`) so CREOMS refreshes over its WebSocket, and send emails inside `after()`, as `app/api/webhooks/xendit/route.ts` does.

- [ ] **Step 1: Write failing tests:**
  - a bad token gives 401;
  - the Xendit sample event (an unknown id) gives 200 and is ignored;
  - `refund.succeeded` for a known `pending` refund, read back as SUCCEEDED, gives 200, the row is `succeeded`, and `fetch` hit `GET /refunds/rfd_1`;
  - a body claiming `SUCCEEDED` while the read-back says `FAILED` leaves the row `failed`;
  - a read-back 500 gives 503.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(refunds): Xendit refund and payout webhook`.

### Task 6: Internal API for CREOMS

**Files:**
- Modify: `lib/orders/creoms-credential.ts`, adding `export const creomsRefundCredential = { audience: "brenraphaels-refunds", scope: "refunds:write" } as const;`
- Create: `app/api/internal/refunds/route.ts`, `app/api/internal/refunds/[id]/retry/route.ts`, `app/api/internal/refunds/[id]/manual/route.ts`
- Test: `__tests__/internal-refunds-route.test.ts`

**Interfaces** (all `Cache-Control: no-store`; 401 without a valid `creomsRefundCredential`):
- `POST /api/internal/refunds`, body validated with zod as `IssueInput`. It returns `200 { refund: RefundView }` for every status, failures included. Bad input gives 400, and the over-refund error gives 409 `{ error }`.
- `GET /api/internal/refunds?from&to` returns `{ refunds: RefundView[] }`. Bad dates give 400.
- `POST /api/internal/refunds/{id}/retry` returns `{ refund }`. From a status that can't be retried it gives 409 `{ error: "Only a failed refund can be sent again." }`.
- `POST /api/internal/refunds/{id}/manual` with body `{ proofFileId, reference, recordedByName }` returns `{ refund }`. A wrong status gives 409.
- `RefundView = { id; orderId; source; sourceId; amountInCentavos; rail; status; xenditId; destinationMethod; destinationMasked; failureReason; approvedByName; createdAt; settledAt }`, with ISO strings. Export the type from `lib/refunds/store.ts`; CREOMS mirrors it in slice 2.

- [ ] **Step 1: Write failing tests**, in the style of `internal-xendit-transactions-route.test.ts`:
  - a wrong scope gives 401;
  - a successful issue returns `pending`;
  - a Xendit refusal returns 200 with `status:"failed"`;
  - the over-refund case gives 409;
  - the list is filtered by `from` and `to`;
  - retry from `pending` gives 409;
  - manual from `failed` gives `manual-done`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Mint the CREOMS side of the credential in slice 2; add `CREOMS_SERVICE_SECRET` reuse here, with no new env var.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(refunds): internal refund API for CREOMS`.

### Task 7: Customer gives a destination for a waiting refund

**Files:**
- Create: `app/api/refunds/[id]/destination/route.ts`, `app/(shop)/account/refunds/[id]/page.tsx` (match the existing account route group; `ls app` to confirm its name)
- Test: `__tests__/refund-destination-route.test.ts`

**Interfaces:**
- `POST` from the signed-in Customer, body `refundDestinationInput` (`lib/returns/refund-destination.ts`).
  - The Customer must own the refund. Otherwise the answer is 404, not 403.
  - The refund must be `waiting-destination`. Otherwise 409 `"This refund no longer needs your account details."`.
  - It upserts `customer_refund_destinations` (as the return flow does in `change-refund-destination.ts`), then `sendWaitingRefunds`.
- The page shows the amount and Order number, with the same fields as the return form's destination section. Reuse its field component from `components/features/orders/return-request-form.tsx`, extracting it if it isn't already separate. After saving it shows "₱X is on its way back to your …".

- [ ] **Step 1: Write failing tests:**
  - another Customer gets 404;
  - the owner with a valid GCash destination gets 200, the refund is `pending`, and exactly one payout was sent;
  - a second submit gets 409.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(refunds): customer gives refund account for a waiting refund`.

### Task 8: Backfill, docs, checks and PR

**Files:**
- Create: `scripts/backfill-order-refunds.mjs`. It inserts one `manual-done` row per `order_returns` with status `refunded` and per `order_cancellations` with a `refund_proof_file_id`, using `source`, `source_id`, the amount, `refund_proof_file_id` and `refund_reference`. It uses `on conflict do nothing`, so running it twice is safe, and prints the counts.
- Modify: `CONTEXT.md` (storefront), adding a **Refund** entry: one row per refund, the rails, the statuses, and "Xendit settles it by webhook".

- [ ] **Step 1:** Run `node --env-file-if-exists=.env scripts/backfill-order-refunds.mjs` against a Neon branch first, then production. (Migrations are pre-approved; run the migration with `npm run db:migrate` before it.) Record the printed counts in the PR.
- [ ] **Step 2:** Run `npx next typegen && npx tsc --noEmit && npm test`. Expected: all pass.
- [ ] **Step 3:** Branch from `origin/main` (`git switch -c xendit-refunds origin/main`, carrying the commits over if they were made elsewhere), push, and open the PR. Its body names the owner steps:
  - register `https://<shop>/api/webhooks/xendit/refunds` for the Refund and Payout events in Xendit's test dashboard;
  - switch on Payouts for the test account.
- [ ] **Step 4:** Open a verification issue in `fjdvm/epic-crms` for the live sandbox checks (spec, "Verification" → manual run steps 1–2).
