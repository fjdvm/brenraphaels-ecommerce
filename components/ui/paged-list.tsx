"use client";

import { Children, useRef, useState, type ReactNode } from "react";

import { ListPagination } from "@/components/ui/list-pagination";
import { paginate } from "@/lib/pagination";

/**
 * A `<ul>` of server-rendered items shown a page at a time in the browser. Each child should be an `<li>`;
 * turning a page needs no server request and scrolls back to the list's top.
 */
export function PagedList({ children, pageSize, label, pagesLabel, className }: {
  children: ReactNode;
  pageSize: number;
  /** The list's accessible name, e.g. "Deliveries". */
  label: string;
  /** The page controls' accessible name, e.g. "Delivery pages". */
  pagesLabel: string;
  className?: string;
}) {
  const [page, setPage] = useState(1);
  const top = useRef<HTMLUListElement>(null);
  const items = Children.toArray(children);
  const shown = paginate(items, page, pageSize);
  return (
    <div className="flex flex-col gap-[30px]">
      <ul aria-label={label} className={className} ref={top}>
        {shown.items}
      </ul>
      <ListPagination
        firstIndex={shown.firstIndex}
        label={pagesLabel}
        onPage={(next) => {
          setPage(next);
          top.current?.scrollIntoView?.({ block: "start" });
        }}
        page={shown.page}
        pageCount={shown.pageCount}
        shown={shown.items.length}
        total={items.length}
      />
    </div>
  );
}
