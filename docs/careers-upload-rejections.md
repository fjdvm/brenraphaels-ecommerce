# Careers: what the Applicant sees when file-storage refuses an upload

Scope: the Careers upload screens only (profile Documents and Offer documents, all of which reach HRMS). The shop side (Customer return evidence, Senior/PWD ID) is not covered here.

file-storage checks every upload when it is confirmed (fjdvm/brenraphaels-file-storage#37). It answers a refused file with **422** `{ error, reason }` and a temporary scanner outage with **503** `{ error, reason: "scanner-unavailable" }`. `lib/careers/document-files.ts` reads the status and `reason` from the gateway answer and throws an `UploadRefused` whose message is already written for the Applicant (`lib/careers/upload-rejection.ts`). Server Actions return only that message.

| `reason` | The Applicant is told | Next step |
| --- | --- | --- |
| `type-mismatch` | the file is not the kind its name says | choose another file |
| `malware` | the file may be unsafe | choose another file |
| `unsafe-pdf` | the PDF contains something not allowed | save as a plain PDF or choose another |
| `encrypted-pdf` | the PDF is password locked | remove the password and upload again |
| `unsafe-office-file` | the file contains something not allowed | choose another file |
| `not-text` | not a readable Document | choose another file |
| `unreadable-image` | the picture can't be read | retake it, or save as JPG or PNG |
| `image-too-large` | the picture is too large | choose a smaller one |
| `scanner-unavailable` (503) | "still checking files for safety, try again in a moment" | **Retry**, same file kept |
| anything else | a general "we couldn't accept that file" | choose another file |

- A refused file clears the chosen file (`rejected: true` in the action result) so the form is ready for another one; nothing else the person entered is touched.
- A busy scanner keeps the chosen file. The dialog's **Retry** sends the same file again without choosing it again.
- The code, the signature name, the file name and file-storage's own error text are never shown and never logged. An unrecognised answer falls back to the generic retryable message.
- No new endpoint or response was added on the Careers side; only the existing upload and confirm results carry the new messages.
