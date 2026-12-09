/**
 * Which build of the frontend is running, and whether it is the current one.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS: THE RUNBOOK'S STEP 0 CANNOT SEE THE FRONTEND.
 *
 * Step 0 of the deployment runbook discriminates between "the patch is not
 * deployed" and "the patch is deployed and something else is wrong" by reading
 * the API's `/health`. That works because nothing caches `/health`.
 *
 * With Firebase Hosting in front of the frontend, **a stale bundle is now the
 * likely case** — a browser holding a cached `index.html` runs last week's
 * JavaScript against this week's API, and every symptom points at the API.
 * There was no frontend-side check at all, so the question "is this person even
 * running the build I deployed" had no answer.
 *
 * Two ways to ask it now:
 *
 *   From outside — `curl https://<host>/build-info.json`. No sign-in, no
 *   console, and the file is served `no-cache`, so the answer is what Hosting
 *   is serving right now rather than what a CDN kept.
 *
 *   From inside — the running bundle knows its own id (compiled in), fetches
 *   that file, and compares. A difference means this tab is stale, which is a
 *   fact about the tab and not about the server.
 * ─────────────────────────────────────────────────────────────────────────
 */

declare const __BUILD_ID__: string;
declare const __BUILD_SOURCE__: 'env' | 'git' | 'timestamp';
declare const __BUILD_DIRTY__: boolean;
declare const __BUILT_AT__: string;

export interface BuildInfo {
  buildId: string;
  /**
   * Where the id came from. `timestamp` identifies the BUILD and not the code —
   * it is not a commit and must not be looked up as one.
   */
  source: 'env' | 'git' | 'timestamp';
  /** The working tree had uncommitted changes when this was built. */
  dirty: boolean;
  builtAt: string;
}

/* Guarded, because these are compile-time substitutions: in a test runner or a
 * consumer that does not apply the vite `define`, they are simply not there,
 * and a bare reference is a ReferenceError at import time. */
export const BUILD: BuildInfo = {
  buildId: typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'unknown',
  source: typeof __BUILD_SOURCE__ === 'string' ? __BUILD_SOURCE__ : 'timestamp',
  dirty: typeof __BUILD_DIRTY__ === 'boolean' ? __BUILD_DIRTY__ : false,
  builtAt: typeof __BUILT_AT__ === 'string' ? __BUILT_AT__ : '',
};

/** A short line a person can read off the screen or paste into a ticket. */
export function buildLabel(info: BuildInfo = BUILD): string {
  const suffix = info.source === 'timestamp' ? ' (build only — not a commit)' : info.dirty ? ' (dirty tree)' : '';
  return `build ${info.buildId}${suffix}`;
}

export type StaleCheck =
  | { state: 'current'; running: BuildInfo }
  | { state: 'stale'; running: BuildInfo; deployed: BuildInfo }
  | { state: 'unknown'; running: BuildInfo; reason: string };

/**
 * Compares the running bundle against what Hosting is serving.
 *
 * `state: 'unknown'` is deliberately a third answer rather than being folded
 * into 'current'. A failed fetch, a dev server with no `build-info.json`, or a
 * captive portal returning HTML all mean "this could not be determined" — and
 * reporting that as "you are up to date" is the exact shape of reassurance this
 * whole file exists to avoid.
 */
export async function checkForStaleBundle(): Promise<StaleCheck> {
  try {
    const response = await fetch('/build-info.json', { cache: 'no-store' });
    if (!response.ok) {
      return { state: 'unknown', running: BUILD, reason: `build-info.json responded ${response.status}` };
    }
    const deployed = (await response.json()) as Partial<BuildInfo>;
    if (typeof deployed?.buildId !== 'string') {
      return { state: 'unknown', running: BUILD, reason: 'build-info.json has no buildId' };
    }
    if (deployed.buildId === BUILD.buildId) return { state: 'current', running: BUILD };
    return {
      state: 'stale',
      running: BUILD,
      deployed: {
        buildId: deployed.buildId,
        source: deployed.source ?? 'timestamp',
        dirty: Boolean(deployed.dirty),
        builtAt: deployed.builtAt ?? '',
      },
    };
  } catch (err) {
    return {
      state: 'unknown',
      running: BUILD,
      reason: err instanceof Error ? err.message : 'the check could not be made',
    };
  }
}

/*
 * Exposed on `window` so it can be read from a browser console on a machine
 * that is misbehaving, without needing the app's own UI to be working — which
 * is the situation where the question is most often asked.
 */
declare global {
  interface Window {
    __APP_BUILD__?: BuildInfo;
  }
}
if (typeof window !== 'undefined') window.__APP_BUILD__ = BUILD;
