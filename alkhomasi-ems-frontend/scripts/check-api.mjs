/**
 * Does the API at <url> serve every endpoint this web app calls?
 *
 *   npm run check:api -- https://ems.99labs.space/api/v1
 *
 * Run it before (or right after) deploying either side. Exit 0 when the API
 * serves everything; exit 1 with the missing endpoints, or when the API is too
 * old to answer (it has no /meta endpoint); exit 2 when it cannot be reached.
 */
import path from 'path';
import { fileURLToPath } from 'url';
import { endpointList } from './api-endpoints.mjs';

const base = (process.argv[2] ?? process.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');
if (!/^https?:\/\//.test(base)) {
  console.error('Usage: npm run check:api -- https://<api host>/api/v1   (or set VITE_API_BASE_URL)');
  process.exit(2);
}

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const endpoints = endpointList(src);
console.log(`This web app calls ${endpoints.length} endpoint(s). Asking ${base} ...`);

let res;
try {
  res = await fetch(`${base}/meta/compatibility`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ endpoints }),
  });
} catch (err) {
  console.error(`Cannot reach ${base}: ${err.cause?.message ?? err.message}`);
  process.exit(2);
}

const body = await res.json().catch(() => null);
// /meta is public on every API that has it, so 404 (or, on an API that authenticates before routing, 401) means it predates it.
if (res.status === 404 || res.status === 401) {
  console.error('The API has no /meta endpoint: it is older than this web app. Deploy the backend from the same commit as the web app.');
  process.exit(1);
}
if (!res.ok || !body?.data) {
  console.error(`Unexpected answer (${res.status}): ${body?.message ?? 'not the API (is the URL right, including /api/v1?)'}`);
  process.exit(2);
}

const { missing, build } = body.data;
console.log(`API build: ${build?.commit ?? 'unknown'} (${build?.source ?? 'unknown'})`);
if (!missing.length) {
  console.log('OK: the API serves every endpoint this web app calls.');
  process.exit(0);
}
console.error(`\nThe API lacks ${missing.length} endpoint(s) this web app calls:`);
for (const e of missing) console.error(`  ${e.method.padEnd(6)} ${e.path}`);
console.error('\nDeploy the backend from the same commit as the web app.');
process.exit(1);
