"use client";

import { Button } from "@/components/ui/button";

/**
 * Previous and Next through a list held in the browser; hidden when every row fits on one page. Changing page
 * needs no server request.
 */
export function ListPagination({ label, page, pageCount, firstIndex, shown, total, onPage }: {
  /** Names the list for screen readers, e.g. "Orders pages". */
  label: string;
  page: number;
  pageCount: number;
  firstIndex: number;
  shown: number;
  total: number;
  onPage: (page: number) => void;
}) {
  if (pageCount <= 1) return null;

  return (
    <nav aria-label={label} className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <p className="text-sm tracking-[0.35px] text-muted">
        Showing {firstIndex + 1}–{firstIndex + shown} of {total}
      </p>
      <div className="ml-auto flex items-center gap-3">
        <Button disabled={page <= 1} onClick={() => onPage(page - 1)} size="pill-sm" type="button" variant="pill-outline">
          Previous
        </Button>
        <span className="text-sm font-medium tracking-[0.35px] text-ink">
          Page {page} of {pageCount}
        </span>
        <Button disabled={page >= pageCount} onClick={() => onPage(page + 1)} size="pill-sm" type="button" variant="pill-outline">
          Next
        </Button>
      </div>
    </nav>
  );
}
