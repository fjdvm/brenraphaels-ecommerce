import Link from "next/link";

import { Button } from "@/components/ui/button";

type Filters = { department?: string; employmentType?: string; location?: string };

/** The Careers URL for `page`, keeping the active filters and landing back on the Open roles list. */
export function openRolesHref(filters: Filters, page: number) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(filters)) if (value) params.set(name, value);
  if (page > 1) params.set("page", String(page));
  return `${params.size > 0 ? `/careers?${params}` : "/careers"}#open-roles`;
}

function PageButton({ href, children }: { href?: string; children: string }) {
  if (!href) {
    return (
      <Button variant="pill-outline" size="pill-sm" disabled type="button">
        {children}
      </Button>
    );
  }
  return (
    <Button asChild variant="pill-outline" size="pill-sm">
      <Link href={href}>{children}</Link>
    </Button>
  );
}

/** Previous and Next through the Open roles; hidden when every role fits on one page. */
export function OpenRolesPagination({ filters, page, pageCount, firstIndex, shown, total }: {
  filters: Filters;
  page: number;
  pageCount: number;
  firstIndex: number;
  shown: number;
  total: number;
}) {
  if (pageCount <= 1) return null;

  return (
    <nav aria-label="Open roles pages" className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <p className="text-sm tracking-[0.35px] text-muted">
        Showing {firstIndex + 1}–{firstIndex + shown} of {total}
      </p>
      <div className="ml-auto flex items-center gap-3">
        <PageButton href={page > 1 ? openRolesHref(filters, page - 1) : undefined}>Previous</PageButton>
        <span className="text-sm font-medium tracking-[0.35px] text-ink">
          Page {page} of {pageCount}
        </span>
        <PageButton href={page < pageCount ? openRolesHref(filters, page + 1) : undefined}>Next</PageButton>
      </div>
    </nav>
  );
}
