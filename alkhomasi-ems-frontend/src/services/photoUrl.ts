import { apiClient } from './api/client';

/**
 * Resolves employee photograph URLs, in batches, with a short cache.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS AT ALL
 *
 * List responses used to carry the photograph inline, as a string on every
 * employee row. They now carry `hasPhoto`, a boolean, and the image itself
 * lives in object storage behind a permission-checked endpoint that mints a
 * short-lived presigned URL. That is the right shape — a presigned URL is a
 * credential, and one per row in a cached, logged list response is a few
 * hundred credentials handed out per page load for rows nobody looks at — but
 * it turns one field into one request, and a hundred-row table into a hundred
 * requests.
 *
 * So: every `<Avatar>` that has a photograph to resolve registers its id, the
 * ids are collected for one animation frame, and the whole frame goes out as a
 * single `POST /employees/avatar-urls`. A table renders its rows in one pass,
 * so one pass is one request.
 *
 * The cache is deliberately shorter than the URLs it holds. The server signs
 * for `expiresInSeconds`; this keeps an entry for a little less than that, so a
 * URL is never handed to an `<img>` that is about to expire mid-load.
 * ─────────────────────────────────────────────────────────────────────────
 */

/** Matches the server's `AVATAR_URL_BATCH_LIMIT`. Asserted by the guard suite. */
const BATCH_LIMIT = 100;

/** Safety margin against the server's expiry, in seconds. */
const EXPIRY_MARGIN_SECONDS = 20;

type CacheEntry = { url: string | null; expiresAt: number };

const cache = new Map<string, CacheEntry>();
const waiting = new Map<string, Array<(url: string | null) => void>>();
let scheduled = false;

function resolveWaiters(id: string, url: string | null) {
  const callbacks = waiting.get(id);
  waiting.delete(id);
  callbacks?.forEach((cb) => cb(url));
}

async function flush() {
  scheduled = false;
  const ids = Array.from(waiting.keys()).slice(0, BATCH_LIMIT);
  if (!ids.length) return;

  try {
    const response = await apiClient.post<{ urls: Record<string, string>; expiresInSeconds: number }>(
      '/employees/avatar-urls',
      { ids }
    );
    const urls = response.data?.urls ?? {};
    const ttlMs = Math.max(
      0,
      ((response.data?.expiresInSeconds ?? 120) - EXPIRY_MARGIN_SECONDS) * 1000
    );
    for (const id of ids) {
      /*
       * An id the server did not answer for has no photograph, or is one this
       * caller may not see. Both are cached as `null` — otherwise every render
       * of a row without a photo re-asks, which is the request storm this whole
       * module exists to avoid.
       */
      const url = urls[id] ?? null;
      cache.set(id, { url, expiresAt: Date.now() + ttlMs });
      resolveWaiters(id, url);
    }
  } catch {
    /*
     * A failure is NOT cached. The avatar falls back to the initials tile for
     * this render, and the next one asks again — a photograph is not worth
     * surfacing an error for, and caching the failure would hide the photo
     * until reload once the server came back.
     */
    for (const id of ids) resolveWaiters(id, null);
  }

  // Anything past the batch limit waited its turn rather than being dropped.
  if (waiting.size) schedule();
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  /*
   * A frame, not a microtask. A microtask would flush between two rows of the
   * same table — React renders children in one synchronous pass but effects run
   * per component — and produce one request per row, which is the thing being
   * avoided. One frame collects the whole pass.
   */
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => void flush());
  else setTimeout(() => void flush(), 0);
}

/** Resolves one employee's photograph URL, or null when there isn't one. */
export function getPhotoUrl(employeeId: string): Promise<string | null> {
  const hit = cache.get(employeeId);
  if (hit && hit.expiresAt > Date.now()) return Promise.resolve(hit.url);

  return new Promise((resolve) => {
    const existing = waiting.get(employeeId);
    if (existing) existing.push(resolve);
    else waiting.set(employeeId, [resolve]);
    schedule();
  });
}

/** Drops a cached URL so the next render re-resolves it. Call after an upload. */
export function forgetPhotoUrl(employeeId: string) {
  cache.delete(employeeId);
}

export const __testing = { BATCH_LIMIT, EXPIRY_MARGIN_SECONDS, cache };
