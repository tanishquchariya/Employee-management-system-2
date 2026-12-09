/**
 * Which build of the API is running, for /health and GET /meta.
 *
 * BUILD_COMMIT (set by the deploy) wins; otherwise the checkout's git commit;
 * otherwise "unknown", reported as such rather than guessed.
 */
import { execFileSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const BACKEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function resolveCommit() {
  const fromEnv = (process.env.BUILD_COMMIT ?? '').trim();
  if (fromEnv) return { commit: fromEnv, source: 'env' };
  try {
    const commit = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
      cwd: BACKEND_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000,
    }).trim();
    if (commit) return { commit, source: 'git' };
  } catch { /* not a git checkout */ }
  return { commit: 'unknown', source: 'unknown' };
}

export const API_BUILD = Object.freeze({ ...resolveCommit(), startedAt: new Date().toISOString() });

export default API_BUILD;
