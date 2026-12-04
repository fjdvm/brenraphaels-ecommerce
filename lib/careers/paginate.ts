/** Open roles shown per page on the Careers landing page. */
export const openRolesPageSize = 5;

export type Paginated<T> = { page: number; pageCount: number; firstIndex: number; items: T[] };

/** One page of `items`; a page past the end is held on the last one, so a stale link still shows roles. */
export function paginate<T>(items: T[], requestedPage: number, pageSize: number): Paginated<T> {
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const page = Math.min(Math.max(1, Math.floor(requestedPage) || 1), pageCount);
  const firstIndex = (page - 1) * pageSize;
  return { page, pageCount, firstIndex, items: items.slice(firstIndex, firstIndex + pageSize) };
}
