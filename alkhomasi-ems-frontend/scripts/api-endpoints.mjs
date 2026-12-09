/**
 * Every API endpoint the web app calls, read from its source.
 *
 * Shared by three things that must agree:
 *   - the build (vite.config.ts), which embeds the list so the running app can
 *     ask the API which of them it lacks (POST /meta/compatibility);
 *   - `npm run check:api -- <api base url>`, the deploy check;
 *   - the backend's API-contract suite, which matches them against its routes.
 *
 * A path built from a variable cannot be read statically; the helpers that take
 * a path argument are scanned at their call sites instead (HELPERS below), and
 * anything else is reported as unresolved so it gets looked at.
 */
import fs from 'fs';
import path from 'path';

/** Functions whose first argument is an API path, and the method they use. */
export const HELPERS = { fetchAllPages: 'GET', fetchPdf: 'GET', uploadTo: 'POST', downloadFrom: 'GET' };

/** Files whose variable-path calls are those helpers' own bodies. */
export const HELPER_FILES = ['repositories/paging.ts', 'repositories/invoices.repository.ts', 'services/employeeDocuments.ts'];

function sourceFiles(dir, out = []) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) sourceFiles(p, out);
    else if (/\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f)) out.push(p);
  }
  return out;
}

/** Skips a balanced <...> generic argument list starting at i (which is '<'). */
function skipGenerics(src, i) {
  let depth = 0;
  for (; i < src.length; i += 1) {
    if (src[i] === '<') depth += 1;
    else if (src[i] === '>' && src[i - 1] !== '=') { depth -= 1; if (depth === 0) return i + 1; }
  }
  return i;
}

/** The first argument as a path pattern (`${x}` becomes :param), or null when it is not a literal. */
function readPathArgument(src, i) {
  while (/\s/.test(src[i])) i += 1;
  const quote = src[i];
  if (!['\'', '"', '`'].includes(quote)) return { literal: null, text: src.slice(i, i + 40).split(/[,)\n]/)[0] };
  let out = '';
  for (i += 1; i < src.length && src[i] !== quote; i += 1) {
    if (quote === '`' && src[i] === '$' && src[i + 1] === '{') {
      let depth = 0;
      for (; i < src.length; i += 1) {
        if (src[i] === '{') depth += 1;
        else if (src[i] === '}') { depth -= 1; if (depth === 0) break; }
      }
      out += ':param';
    } else out += src[i];
  }
  return { literal: out };
}

/**
 * `{ calls: [{ method, path, where }], unresolved: [{ method, where, text }] }`
 * for the source under `srcDir`. `path` has no query string.
 */
export function scanApiCalls(srcDir) {
  const helperNames = Object.keys(HELPERS).join('|');
  const calls = [];
  const unresolved = [];
  for (const file of sourceFiles(srcDir)) {
    const src = fs.readFileSync(file, 'utf8');
    const re = new RegExp(`apiClient\\.(get|post|put|patch|delete)\\b|\\b(${helperNames})\\b(?=\\s*[<(])`, 'g');
    let m;
    while ((m = re.exec(src))) {
      // A helper's own definition is not a call.
      if (m[2] && /function\s*$/.test(src.slice(Math.max(0, m.index - 20), m.index))) continue;
      const method = m[1] ? m[1].toUpperCase() : HELPERS[m[2]];
      let i = re.lastIndex;
      if (src[i] === '<') i = skipGenerics(src, i);
      while (/\s/.test(src[i])) i += 1;
      if (src[i] !== '(') continue;
      const arg = readPathArgument(src, i + 1);
      const where = `${path.relative(srcDir, file).replace(/\\/g, '/')}:${src.slice(0, m.index).split('\n').length}`;
      if (arg.literal == null) unresolved.push({ method, where, text: arg.text });
      else calls.push({ method, path: arg.literal.split('?')[0], where });
    }
  }
  return { calls, unresolved };
}

/** The distinct `{ method, path }` pairs, sorted: what the build embeds. */
export function endpointList(srcDir) {
  const seen = new Map();
  for (const c of scanApiCalls(srcDir).calls) seen.set(`${c.method} ${c.path}`, { method: c.method, path: c.path });
  return [...seen.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, e]) => e);
}
