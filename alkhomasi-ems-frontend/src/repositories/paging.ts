import { apiClient } from '../services/api/client';

/** Largest page the API serves (MAX_PAGE_SIZE on the backend). */
export const API_PAGE_SIZE = 200;
/** Beyond this many pages a caller should narrow its query, not load more. */
const MAX_PAGES = 250;

type Params = Record<string, string | number | undefined>;

/**
 * Every row of a list endpoint, page by page.
 *
 * A single `limit: 200` request returns the newest 200 rows and nothing says
 * the rest exist, so totals computed from it are silently short. This follows
 * `meta.totalPages` to the end, and refuses rather than truncating.
 */
export async function fetchAllPages<T>(path: string, params: Params = {}): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1; ; page += 1) {
    const res = await apiClient.get<T[]>(path, { params: { ...params, limit: API_PAGE_SIZE, page } });
    rows.push(...((res.data as T[]) || []));
    const totalPages = (res.meta as { totalPages?: number } | undefined)?.totalPages ?? 1;
    if (page >= totalPages) return rows;
    if (page >= MAX_PAGES) {
      throw new Error(`${path} has more than ${MAX_PAGES * API_PAGE_SIZE} rows for this query; narrow it (for example by date).`);
    }
  }
}
