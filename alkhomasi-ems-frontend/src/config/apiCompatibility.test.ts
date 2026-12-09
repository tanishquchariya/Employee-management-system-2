import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkApiCompatibility, featuresOf, resetApiCompatibilityForTests } from './apiCompatibility';
import { parseApiError } from '../lib/errorHandler';
import { apiClient } from '../services/api/client';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function answer(status: number, body: unknown) {
  const fn = vi.fn(() => Promise.resolve(json(status, body)));
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetApiCompatibilityForTests();
});

describe('API compatibility', () => {
  it('sends the endpoints this build calls and reports compatible when nothing is missing', async () => {
    const fetchFn = answer(200, { success: true, data: { compatible: true, missing: [], build: { commit: 'abc123' } } });
    const result = await checkApiCompatibility();
    expect(result).toEqual({ state: 'compatible', apiBuild: 'abc123' });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/meta\/compatibility$/);
    const sent = JSON.parse(String(init.body)) as { endpoints: { method: string; path: string }[] };
    expect(sent.endpoints.length).toBeGreaterThan(100);
    expect(sent.endpoints).toContainEqual({ method: 'GET', path: '/invoices/summary' });
  });

  it('names the features an older API lacks', async () => {
    answer(200, { success: true, data: { compatible: false, build: { commit: 'old' }, missing: [
      { method: 'GET', path: '/invoices/summary' }, { method: 'POST', path: '/invoices/:param/issue' }, { method: 'GET', path: '/projects' },
    ] } });
    const result = await checkApiCompatibility();
    expect(result.state).toBe('incompatible');
    if (result.state === 'incompatible') {
      expect(result.features).toEqual(['Invoices', 'Projects']);
      expect(result.missing).toHaveLength(3);
    }
  });

  it('treats an API without /meta as older than the web app', async () => {
    answer(404, { success: false, code: 'NOT_FOUND', message: 'Route POST /api/v1/meta/compatibility does not exist on this API.' });
    expect(await checkApiCompatibility()).toEqual({ state: 'api-outdated' });
  });

  it('asks once per page load', async () => {
    const fetchFn = answer(200, { success: true, data: { compatible: true, missing: [], build: { commit: 'x' } } });
    await Promise.all([checkApiCompatibility(), checkApiCompatibility()]);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('groups by the first path segment, with unknown segments named as they are', () => {
    expect(featuresOf([{ method: 'GET', path: '/fnf/summary' }, { method: 'GET', path: '/widgets' }])).toEqual(['Full & Final', 'widgets']);
  });
});

describe('a route-not-found 404', () => {
  it('says the API server is older than the web app, naming the endpoint without the base path', () => {
    const err = Object.assign(new Error('Route GET /api/v1/invoices/summary does not exist on this API.'), { status: 404 });
    const parsed = parseApiError(err);
    expect(parsed.code).toBe('NOT_FOUND');
    expect(parsed.message).toBe('This feature is not available on the API server (GET /invoices/summary). The server is running an older version than this web app; it needs to be updated.');
  });

  it('leaves an ordinary "record not found" 404 as it is', () => {
    const err = Object.assign(new Error('Invoice not found.'), { status: 404 });
    expect(parseApiError(err).message).toBe('Invoice not found.');
  });

  it('reaches callers (and the toast) through the API client with the same message', async () => {
    answer(404, { success: false, code: 'NOT_FOUND', message: 'Route GET /api/v1/invoices/summary does not exist on this API.' });
    await expect(apiClient.get('/invoices/summary', { skipToast: true })).rejects.toMatchObject({
      status: 404,
      message: expect.stringContaining('This feature is not available on the API server (GET /invoices/summary)'),
    });
  });
});
