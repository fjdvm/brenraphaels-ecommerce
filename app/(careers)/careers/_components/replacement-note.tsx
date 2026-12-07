import { RefreshCw } from "lucide-react";

import { dueDateLabel, type RequiredDocument } from "@/lib/careers/application-offer";

/**
 * Under a Submitted Document: HR's open request (why, an optional message and the day to send it by), or the day the Applicant
 * answered one. It uses the notice colours the page already has; the old file is never mentioned or shown.
 */
export function ReplacementNote({ row }: { row: Pick<RequiredDocument, "replacement" | "resubmittedOn"> }) {
  const { replacement, resubmittedOn } = row;
  if (replacement) {
    const due = dueDateLabel(replacement.dueDate);
    return (
      <span role="note" className="mt-1 flex flex-col gap-0.5 border border-line bg-warning-soft px-3 py-2 text-xs text-warning">
        <span className="font-medium">HR asked for a new file{due ? `, due ${due}` : ""}</span>
        <span>{replacement.reason}</span>
        {replacement.message ? <span>{replacement.message}</span> : null}
      </span>
    );
  }
  const date = dueDateLabel(resubmittedOn);
  if (!date) return null;
  return (
    <span className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-success">
      <RefreshCw aria-hidden className="size-3" />
      Resubmitted {date}
    </span>
  );
}
