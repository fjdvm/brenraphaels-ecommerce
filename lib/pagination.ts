export type Paginated<T> = { page: number; pageCount: number; firstIndex: number; items: T[] };

/** One page of `items`; a page past the end is held on the last one, so a stale page still shows rows. */
export function paginate<T>(items: readonly T[], requestedPage: number, pageSize: number): Paginated<T> {
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const page = Math.min(Math.max(1, Math.floor(requestedPage) || 1), pageCount);
  const firstIndex = (page - 1) * pageSize;
  return { page, pageCount, firstIndex, items: items.slice(firstIndex, firstIndex + pageSize) };
}

/** The page that holds the item at `index` (1-based); page 1 when it is not in the list. */
export function pageOf(index: number, pageSize: number): number {
  return index < 0 ? 1 : Math.floor(index / pageSize) + 1;
}
