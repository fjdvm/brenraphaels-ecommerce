"use client";

import { useState } from "react";

import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

import { employeeDeletionMessage } from "@/lib/careers/employee-deletion-message";

import { deleteApplicantAccount, type DeleteApplicantAccountState } from "./actions";

const failed = "We couldn't delete your account. Please check your connection and try again.";
const cardClass = "flex flex-col gap-4 border border-line bg-white p-6 sm:p-10";

/**
 * Delete account is not optimistic: the confirm dialog comes first, then the spinner shows at once and the result
 * waits for the server. A refusal lists every Application still in progress.
 */
export function DeleteAccountCard({ employee }: {
  /** Set when this email belongs to someone who works here now: deleting is not offered, and the Portal is. */
  employee?: { portalUrl: string | null };
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [state, setState] = useState<DeleteApplicantAccountState>({});

  async function confirm() {
    setState({});
    setPending(true);
    try {
      // On success the action signs out and redirects, so the spinner stays until the page changes.
      const result = await deleteApplicantAccount();
      if (result) {
        setState(result);
        setPending(false);
      }
    } catch {
      setState({ error: failed });
      setPending(false);
    }
  }

  const blockers = state.blockers ?? [];

  return (
    <section className={cardClass} aria-labelledby="delete-account-heading">
      <h2 id="delete-account-heading" className="font-serif text-[22px] leading-[1.3] text-primary">Delete account</h2>
      <p className="text-sm leading-[1.6] tracking-[0.35px] text-body">
        This removes your profile, documents and login, and signs you out. Finished applications stay with our HR team without your contact details.
        You can&apos;t delete your account while an application is still in progress.
      </p>
      {employee ? (
        <div className="flex flex-col gap-3 bg-surface px-5 py-4 text-sm text-body" role="status" data-testid="employee-cannot-delete">
          <p>{employeeDeletionMessage}</p>
          {employee.portalUrl ? (
            <Button asChild size="pill-sm" variant="pill-outline" className="self-start">
              <Link href={employee.portalUrl}>Go to Portal</Link>
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="flex justify-end">
          <Button onClick={() => { setState({}); setOpen(true); }} size="pill-sm" type="button" variant="pill-outline">
            Delete my account
          </Button>
        </div>
      )}
      <Dialog onOpenChange={(next) => !pending && setOpen(next)} open={open}>
        <DialogContent>
          <DialogTitle className="font-serif text-3xl leading-tight text-primary">Delete your Careers account?</DialogTitle>
          <DialogDescription className="mt-3 leading-7 text-on-surface-variant">
            Your profile, documents and login are removed for good. You can&apos;t undo this.
          </DialogDescription>
          {blockers.length > 0 ? (
            <div className="mt-4 bg-surface px-8 py-4 text-sm text-body" role="alert">
              <p className="font-medium text-ink">Your account can&apos;t be deleted yet. Still in progress:</p>
              <ul className="mt-2 list-disc space-y-1 text-xs">
                {blockers.map((blocker) => (
                  <li key={blocker.referenceNumber}>Application {blocker.referenceNumber} ({blocker.status})</li>
                ))}
              </ul>
              <p className="mt-2 text-xs">Withdraw it from Your applications, or wait until it is decided.</p>
            </div>
          ) : null}
          {state.error ? <p className="mt-3 text-sm text-red-700" role="alert">{state.error}</p> : null}
          <div className="mt-6 flex flex-col-reverse justify-end gap-3 sm:flex-row">
            <Button disabled={pending} onClick={() => setOpen(false)} size="lg" type="button" variant="outline">
              Keep my account
            </Button>
            <Button disabled={blockers.length > 0} loading={pending} onClick={confirm} size="lg" type="button">
              {pending ? "Deleting…" : "Delete my account"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
