# Careers account retention

Implements fjdvm/brenraphaels-ecommerce#468 (HRMS spec #628).

## Daily job

`.github/workflows/careers-account-retention.yml` calls `GET /api/cron/careers-account-retention` with
`Authorization: Bearer <CRON_SECRET>` (same secret and `STOREFRONT_URL` variable as the other cron workflows).
An account is dormant when its last Application, or its last profile change when it has none, is older than
`CAREERS_ACCOUNT_RETENTION_YEARS` (default 2, whole years from 1 to 20). Each dormant account is deleted on its own, so one
failure never stops the rest. The run records one `careers_account.purged` Audit Event (counts only) when it deleted
something, and answers HTTP 500 while any account is still pending so the schedule shows it.

## Erase on request (HRMS)

`POST /api/hr-ats/accounts/erase`, signed like the HR-ATS webhook (`X-HR-ATS-Signature: sha256=<HMAC of the raw body with
HR_ATS_WEBHOOK_SECRET>`). Body: `{ "applicantId": "..." }` or `{ "referenceNumber": "..." }`.

| Answer | Meaning |
| --- | --- |
| 200 `{ status: "erased", documents, applicationsKept, alreadyErased }` | Done. A repeat answers `alreadyErased: true`. |
| 409 `{ status: "held" }` | HRMS has an active retention hold; nothing was touched. |
| 202 `{ status: "pending", reason }` | Files, the login or Careers could not be reached; the account is whole. HRMS shows it as pending and retries. |

The deletion is recorded as `careers_account.deleted_on_request` (HRMS records who asked, one event per fact).

## What is deleted

File-storage Files (`DELETE /files/:id`, absent counts as removed) and the Careers login go first; then the Documents,
education, work history and profile. Applications that HRMS keeps stay linked to a profile reduced to `[removed]`; an account
with none is removed entirely. A hold on any of the account's Applications (`hrms_retention_holds`, read only) blocks both paths.

## Manual setup

Set on the Azure Container App `ca-ecommerce`: `CAREERS_NEON_PROJECT_ID` and `CAREERS_NEON_BRANCH_ID` (the Careers Neon Auth
project, ADR-0006; without them logins cannot be removed and accounts stay pending) and `NEON_API_KEY` (or
`CAREERS_NEON_API_KEY`). `CAREERS_ACCOUNT_RETENTION_YEARS` is optional.
