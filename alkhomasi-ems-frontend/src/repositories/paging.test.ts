import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchAllPages } from './paging';

function page(rows: number[], totalPages: number): Response {
  return new Response(JSON.stringify({ success: true, data: rows, meta: { totalPages } }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('fetchAllPages', () => {
  it('follows totalPages to the end instead of stopping at the first page', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const n = Number(new URL(String(input), 'http://x').searchParams.get('page'));
      return Promise.resolve(page([n * 10 + 1, n * 10 + 2], 3));
    });
    vi.stubGlobal('fetch', fetchMock);
    const rows = await fetchAllPages<number>('/attendance', { from: '2026-09-01' });
    expect(rows).toEqual([11, 12, 21, 22, 31, 32]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const first = new URL(String(fetchMock.mock.calls[0][0]), 'http://x');
    expect(first.searchParams.get('limit')).toBe('200');
    expect(first.searchParams.get('from')).toBe('2026-09-01');
  });

  it('treats an unpaginated response as one page', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({ data: [1, 2] }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    }))));
    expect(await fetchAllPages<number>('/performance/promotions')).toEqual([1, 2]);
  });
});
