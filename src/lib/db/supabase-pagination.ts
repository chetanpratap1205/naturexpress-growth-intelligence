/**
 * Helpers for safely reading >1,000 rows from Supabase PostgREST.
 * PostgREST defaults to a 1,000-row max response; without `.range()` pagination,
 * workspaces with 2,400+ LinkedIn connections silently truncate counts, filters,
 * exports, and duplicate checks.
 */

export interface RangeQueryResult<T> {
  data: T[] | null;
  error: { code?: string; message: string } | null;
}

export interface RangeQueryable<T> {
  range(from: number, to: number): PromiseLike<RangeQueryResult<T>>;
}

export const DEFAULT_PAGE_SIZE = 1000;
export const DEFAULT_MAX_ROWS = 50_000;

export async function fetchAllRows<T>(
  buildQuery: () => RangeQueryable<T>,
  options?: { pageSize?: number; maxRows?: number },
): Promise<{ data: T[]; error: { code?: string; message: string } | null }> {
  const pageSize = Math.max(1, Math.min(options?.pageSize ?? DEFAULT_PAGE_SIZE, 1000));
  const maxRows = Math.max(pageSize, options?.maxRows ?? DEFAULT_MAX_ROWS);
  const all: T[] = [];

  for (let from = 0; from < maxRows; from += pageSize) {
    const to = from + pageSize - 1;
    const res = await buildQuery().range(from, to);
    if (res.error) {
      return { data: all, error: res.error };
    }
    const batch = res.data || [];
    if (batch.length === 0) break;
    all.push(...batch);
    if (batch.length < pageSize) break;
  }

  return { data: all, error: null };
}

export function chunkArray<T>(items: T[], chunkSize: number): T[][] {
  if (items.length === 0) return [];
  const size = Math.max(1, chunkSize);
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}
