# Careers: HR's requests for a new file, and replacing a document

Scope: Careers only (the part connected to HRMS), on My Application's "Documents to submit" card. HRMS owns the data and every rule (fjdvm/hrms#662); Careers reads it and sends the new file through HRMS's Careers document endpoint.

## What the Applicant sees
- **HR asked for a new file.** A Submitted document with an open request shows a note under its name: "HR asked for a new file, due 20 Dec", the reason in plain words, and HR's optional message. The row's button reads **Upload new file**. Documents without an open request show no note.
- **Resubmitted.** After the Applicant uploads, the note becomes "Resubmitted 11 Dec" (the day, in Manila time).
- **Replace.** Every Submitted document has a **Replace** button while the Offer is open. Both buttons open the existing upload dialog.
- **Closed.** Once the Application is Hired, Declined, Withdrawn or forfeited, the card has no upload buttons (it is read-only or hidden), as before.
- The previous file, any file name and the history are never shown: Careers does not read HRMS's history table.

## How it works
1. `lib/careers/document-replacements.ts` reads `hrms_document_replacement_requests` for the Offer (open and resubmitted rows; cancelled ones are ignored; a newer request replaces an older one). It reads as none until HRMS has created the table.
2. The browser uploads to file-storage, which checks the file (type, size, malware; see `docs/careers-upload-rejections.md` for the messages).
3. `POST /api/careers/offers/{id}/documents` on HRMS swaps the current file, keeps the old one as Staff-only history, resolves the open request and records the Audit Event. Repeating the same call changes nothing. Careers writes none of this and sends no Audit Event of its own.
4. If HRMS or file-storage fails, the Applicant is told it did not go through and the current file stays; nothing is recorded.

## Refusals from HRMS (409), shown as plain reasons
`locked` (already checked), `closed`, `forfeited`, `declined`, `withdrawn`, `draft` (`lib/careers/hrms-refusal.ts`). Any other answer is the general "try again" message. HRMS says nothing is locked today, so `locked` appears once HR starts verifying documents.

## Screen change (for the PR)
No frame was changed. The existing card, row and warning-notice styles are reused; added: the request note (square, notice colours), "Resubmitted" text, and the Replace / Upload new file buttons.
