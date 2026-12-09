/**
 * Whether the API server this web app talks to serves every endpoint it calls.
 *
 * The web app and the API are deployed separately. When the API is older, each
 * page that needs a newer endpoint fails on its own with a 404, and nothing
 * says why. This asks once (POST /meta/compatibility, with the list the build
 * embedded) and the shell shows one banner naming what will not work.
 *
 * An API without /meta at all predates this check, so it is older than this
 * web app by definition.
 */
import { apiClient } from '../services/api/client';
import { parseApiError } from '../lib/errorHandler';
import { BUILD } from './buildInfo';

export interface MissingEndpoint { method: string; path: string }

export type ApiCompatibility =
  | { state: 'compatible'; apiBuild: string }
  | { state: 'incompatible'; apiBuild: string; missing: MissingEndpoint[]; features: string[] }
  | { state: 'api-outdated' }
  | { state: 'unknown'; reason: string };

const ENDPOINTS: ReadonlyArray<MissingEndpoint> = typeof __API_ENDPOINTS__ === 'undefined' ? [] : __API_ENDPOINTS__;

/** Feature names for the first path segment, for the banner. */
const FEATURES: Record<string, string> = {
  invoices: 'Invoices', 'credit-notes': 'Credit notes', clients: 'Clients', projects: 'Projects',
  timesheets: 'Timesheets', fnf: 'Full & Final', payroll: 'Payroll', leave: 'Leave', attendance: 'Attendance',
  employees: 'Employees', departments: 'Departments', designations: 'Designations', performance: 'Performance',
  reports: 'Reports', dashboard: 'Dashboard', settings: 'Settings', roles: 'Roles', users: 'Users',
  profile: 'Profile', notifications: 'Notifications', trainees: 'Trainees', certificates: 'Certificates',
  'audit-logs': 'Audit log', auth: 'Sign-in',
};

export function featuresOf(missing: ReadonlyArray<MissingEndpoint>): string[] {
  const names = missing.map((e) => {
    const first = e.path.split('/').filter(Boolean)[0] ?? '';
    return FEATURES[first] ?? first;
  });
  return [...new Set(names)].sort();
}

interface CompatibilityResponse { compatible: boolean; missing: MissingEndpoint[]; build?: { commit?: string } }

let pending: Promise<ApiCompatibility> | null = null;

/** Asked once per page load; later callers share the answer. */
export function checkApiCompatibility(): Promise<ApiCompatibility> {
  pending ??= (async (): Promise<ApiCompatibility> => {
    if (!ENDPOINTS.length) return { state: 'unknown', reason: 'this build carries no endpoint list' };
    try {
      const res = await apiClient.post<CompatibilityResponse>(
        '/meta/compatibility',
        { endpoints: ENDPOINTS, clientBuild: BUILD.buildId.slice(0, 80) },
        { skipToast: true },
      );
      const apiBuild = res.data?.build?.commit ?? 'unknown';
      const missing = res.data?.missing ?? [];
      return missing.length
        ? { state: 'incompatible', apiBuild, missing, features: featuresOf(missing) }
        : { state: 'compatible', apiBuild };
    } catch (error) {
      const parsed = parseApiError(error);
      // Only an API without /meta answers 404 here (or 401, on one that authenticates before routing).
      if (parsed.status === 404 || parsed.status === 401) return { state: 'api-outdated' };
      return { state: 'unknown', reason: parsed.message };
    }
  })();
  return pending;
}

/** For the unit tests. */
export function resetApiCompatibilityForTests(): void {
  pending = null;
}
