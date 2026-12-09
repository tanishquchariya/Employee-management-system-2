/**
 * Guards for the role-permission cache.
 *
 * The claim: permission lookups are cached for at most TTL_MS, and **any** write
 * to the Role collection clears the cache so a revoked permission stops working
 * on the next request rather than when a timer happens to expire.
 *
 * Runs in its own process under `npm test`, for the same reason as
 * `tests/verify-audit-record.mjs`: it substitutes a stub for mongoose via a module
 * loader, and a stubbed database driver has no business inside the suite that
 * runs against a real one. With node_modules installed, `tests/verify-authz.mjs`
 * covers permission behaviour end to end against the in-memory layer.
 *
 *     npm test -- verify-permission-cache
 *
 * The important checks here are BEHAVIOURAL. Asserting that a post hook is
 * registered is not the claim — the claim is that running it empties the cache,
 * so each hook is executed.
 */
import { register } from 'node:module';
register(new URL('./stubs/audit/loader.mjs', import.meta.url));

import fs from 'fs';
import path from 'path';

const cache = await import('../src/config/permissionCache.js');
const { Role } = await import('../src/models/role.model.js');
const auth = await import('../src/middleware/auth.middleware.js');
const rbac = await import('../src/middleware/rbac.middleware.js');
const { ROLES, PERMISSIONS, DEFAULT_ROLE_PERMISSIONS } = await import('../src/config/permissions.js');
const { IMMUTABLE_QUERY_OPS } = await import('../src/models/auditImmutability.js');
const { ROLE_WRITE_OPS } = cache;

let passed = 0;
const failures = [];
function check(name, fn) {
  try {
    const result = fn();
    const settle = (r) => {
      if (r === true) { passed += 1; console.log(`  ok   ${name}`); }
      else { failures.push(`${name} — ${r}`); console.log(`  FAIL ${name} — ${r}`); }
    };
    if (result && typeof result.then === 'function') return result.then(settle, (e) => settle(`threw ${e.message}`));
    settle(result);
  } catch (err) {
    failures.push(`${name} — threw ${err.message}`);
    console.log(`  FAIL ${name} — threw ${err.message}`);
  }
  return undefined;
}
const read = (f) => fs.readFileSync(path.resolve(f), 'utf8');
const stripComments = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

/* Count the real query the resolver makes. */
let dbHits = 0;
const realFindOne = Role.findOne.bind(Role);
Role.findOne = (...args) => { dbHits += 1; return realFindOne(...args); };

/* The dashboard's permission checks, enumerated from its own source. */
const DASHBOARD_CHECKS = [...stripComments(read('src/modules/dashboard/dashboard.module.js'))
  .matchAll(/userHasPermission\(\s*(?:req\.user|user)\s*,\s*PERMISSIONS\.(\w+)\s*\)/g)].map((m) => m[1]);

async function oneDashboardRequest(role) {
  dbHits = 0;
  for (const perm of DASHBOARD_CHECKS) await rbac.userHasPermission({ role }, PERMISSIONS[perm]);
  return dbHits;
}

console.log('Measurement');

check('the dashboard really does resolve permissions many times', () => {
  // Non-vacuity for everything below: if the handler only checked once, the
  // cache would be measuring nothing.
  return DASHBOARD_CHECKS.length >= 8
    || `only ${DASHBOARD_CHECKS.length} permission check(s) found in the dashboard module`;
});

await check('one request collapses to a single query', async () => {
  cache.resetPermissionCache();
  const hits = await oneDashboardRequest(ROLES.HR_ADMIN);
  return hits === 1 || `${hits} Role.findOne call(s) for ${DASHBOARD_CHECKS.length} permission checks`;
});

await check('a second request inside the TTL makes no query at all', async () => {
  const hits = await oneDashboardRequest(ROLES.HR_ADMIN);
  return hits === 0 || `${hits} Role.findOne call(s) on a warm cache`;
});

await check('Super Admin still never touches the database', async () => {
  cache.resetPermissionCache();
  const hits = await oneDashboardRequest(ROLES.SUPER_ADMIN);
  return hits === 0 || `${hits} Role.findOne call(s) for a role that bypasses permission checks`;
});

console.log('\nInvalidation');

await check('an explicit invalidation forces a fresh read', async () => {
  cache.resetPermissionCache();
  await oneDashboardRequest(ROLES.HR_ADMIN);
  cache.invalidatePermissionCache();
  const hits = await oneDashboardRequest(ROLES.HR_ADMIN);
  return hits === 1 || `${hits} Role.findOne call(s) after invalidation; the cache was not cleared`;
});

check('every mongoose write helper has a post hook registered', () => {
  /*
   * Rule 4: the expectation comes from a DIFFERENT source than the thing under
   * test.
   *
   * The first version of this check compared `ROLE_WRITE_OPS` against the hooks
   * built FROM `ROLE_WRITE_OPS` — it compared the list to itself, so deleting an
   * op from the list deleted it from the expectation too and the check passed on
   * a cache that a `deleteMany` would no longer clear. A mutation proved it:
   * removing `deleteMany` produced no failure anywhere.
   *
   * `IMMUTABLE_QUERY_OPS` in `models/auditImmutability.js` is an independently
   * maintained enumeration of every mongoose query helper that writes, kept for
   * the audit trail. Using it as the expectation means the two lists have to
   * agree, and a mongoose upgrade that adds a helper shows up in both places or
   * fails here.
   */
  const registered = new Map((Role.schema?.postHooks ?? []).map((h) => [h.name, h]));
  if (!registered.size) return 'no post hooks are registered on the Role schema at all';

  const expected = new Set([...IMMUTABLE_QUERY_OPS, 'save', 'insertMany']);
  if (expected.size < 8) return `the independent op list has only ${expected.size} entries; the comparison would be weak`;

  const missing = [...expected].filter((op) => !registered.has(op));
  if (missing.length) {
    return `${missing.join(', ')} would not clear the cache — a revoked permission would keep working`;
  }
  /* And the declared list must not have drifted away from that source either. */
  const undeclared = [...expected].filter((op) => !cache.ROLE_WRITE_OPS.includes(op));
  return undeclared.length === 0
    || `ROLE_WRITE_OPS omits ${undeclared.join(', ')}, which auditImmutability lists as a write helper`;
});

check('updateOne and deleteOne are registered as document AND query middleware', () => {
  // `doc.updateOne()` and `Model.updateOne()` are different middleware in
  // mongoose. Registering only the query form lets a document-level write
  // through silently — the exact gap the audit trail's hooks were written for.
  const registered = new Map((Role.schema?.postHooks ?? []).map((h) => [h.name, h]));
  const problems = [];
  for (const op of ['updateOne', 'deleteOne']) {
    const hook = registered.get(op);
    if (!hook) { problems.push(`${op} not registered`); continue; }
    if (hook.scope?.document !== true || hook.scope?.query !== true) {
      problems.push(`${op} scope is ${JSON.stringify(hook.scope)}`);
    }
  }
  return problems.length === 0 || problems.join('; ');
});

await check('running each hook actually empties the cache', async () => {
  /*
   * The claim, executed. "A hook is registered" is presence; this is behaviour —
   * each handler is invoked and the cache must be empty afterwards.
   */
  const registered = (Role.schema?.postHooks ?? []).filter((h) => cache.ROLE_WRITE_OPS.includes(h.name));
  if (!registered.length) return 'no hooks to run';
  const ineffective = [];
  for (const hook of registered) {
    cache.resetPermissionCache();
    await oneDashboardRequest(ROLES.HR_ADMIN);
    if (cache.permissionCacheStats().size === 0) return 'the cache was already empty; the test proves nothing';
    let called = false;
    await hook.fn.call({}, {}, () => { called = true; });
    if (!called) ineffective.push(`${hook.name} (never called next())`);
    else if (cache.permissionCacheStats().size !== 0) ineffective.push(`${hook.name} (cache still holds entries)`);
  }
  return ineffective.length === 0 || `hooks that do not clear the cache: ${ineffective.join(', ')}`;
});

check('no Role.bulkWrite exists, since it would bypass the hooks', () => {
  // mongoose runs no middleware for bulkWrite. The gap is closed by asserting
  // the call does not exist, not by assuming nobody will add it.
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js')) {
        if (/\bRole\.bulkWrite\s*\(/.test(stripComments(read(full)))) offenders.push(full);
      }
    }
  };
  walk('src');
  return offenders.length === 0 || `${offenders.join(', ')} would change permissions without clearing the cache`;
});

check('invalidation is enforced at the model, not at the call sites', () => {
  /*
   * There are three role-write handlers today. Hooking them individually works
   * until a fourth is added, and a missed invalidation on a permission cache
   * means a revoked permission keeps working.
   */
  const model = stripComments(read('src/models/role.model.js'));
  if (!/invalidatePermissionCache\(\)/.test(model)) {
    return 'role.model.js does not clear the cache; invalidation is somewhere that can be forgotten';
  }
  const roleModule = stripComments(read('src/modules/roles/role.module.js'));
  return !/invalidatePermissionCache/.test(roleModule)
    || 'the route handlers clear the cache themselves — that is the pattern the model hooks exist to replace';
});


/* ── The harness has to fire the hooks, or none of the above means anything ── */

await check('a write DISPATCHED the way the driver dispatches clears the cache', async () => {
  /*
   * ───────────────────────────────────────────────────────────────────────
   * THE CLAIM, EXECUTED THROUGH THE DISPATCH RATHER THAN BY HAND.
   *
   * "running each hook actually empties the cache" above pulls the functions
   * off the schema and calls them directly. That proves the hook body works
   * and says nothing about whether a write reaches it — which is exactly how
   * `tests/helpers/memory-db.mjs` ran `execPre` for two phases and `execPost` never, with
   * the only symptom a `verify-authz` failure that read as a scope bug.
   *
   * So this goes through `schema.s.hooks.execPost`, the internal real mongoose
   * dispatches through and the one `tests/helpers/memory-db.mjs` calls, for EVERY op in
   * ROLE_WRITE_OPS. A warm cache before, empty after, per op.
   * ───────────────────────────────────────────────────────────────────────
   */
  const dispatch = Role.schema?.s?.hooks?.execPost;
  if (typeof dispatch !== 'function') return 'the schema exposes no s.hooks.execPost to dispatch through';

  const notCleared = [];
  for (const op of ROLE_WRITE_OPS) {
    cache.resetPermissionCache();
    await auth.getPermissionsForRole(ROLES.HR_ADMIN);
    if (cache.permissionCacheStats().size === 0) return `the cache did not warm before dispatching ${op}`;

    const err = await new Promise((resolve) => {
      try { dispatch.call(null, op, {}, [{}], resolve); } catch (thrown) { resolve(thrown); }
    });
    if (err) return `dispatching ${op} failed: ${err.message}`;
    if (cache.permissionCacheStats().size !== 0) notCleared.push(op);
  }

  return notCleared.length === 0
    ? true
    : `${notCleared.join(', ')} left the cache populated — a write through that op would serve `
      + 'the pre-write permission set for up to the TTL';
});

await check('REVERSE TEST: an op with no registered hook does NOT clear the cache', async () => {
  /*
   * Without this, the check above passes against a dispatch that empties the
   * cache for anything it is handed — including an op nobody registered.
   */
  const dispatch = Role.schema?.s?.hooks?.execPost;
  cache.resetPermissionCache();
  await auth.getPermissionsForRole(ROLES.HR_ADMIN);
  const warmed = cache.permissionCacheStats().size;

  await new Promise((resolve) => dispatch.call(null, 'notAnOpAnyoneRegistered', {}, [{}], resolve));
  return cache.permissionCacheStats().size === warmed
    ? true
    : 'the dispatch cleared the cache for an unregistered op, so the check above proves nothing';
});

check('the in-memory harness executes post hooks on every write path it implements', () => {
  /*
   * ───────────────────────────────────────────────────────────────────────
   * EVERY CHECK ABOVE RAN THE HOOKS DIRECTLY. NOTHING RAN A WRITE.
   *
   * "running each hook actually empties the cache" pulls the functions off
   * the schema and calls them, which proves the hook body is correct and
   * says nothing about whether a write reaches it. `tests/helpers/memory-db.mjs` ran
   * `execPre` on the save path — with a comment explaining why skipping it
   * would be wrong — and called `execPost` nowhere, on any path, for any
   * model. So the cache was never invalidated by a write under test, and the
   * only visible symptom was one `verify-authz` failure that read as a scope
   * bug.
   *
   * Derived from the file, not from a list typed here: every `Model.<op> =`
   * the harness defines, intersected with `ROLE_WRITE_OPS`, must run post
   * hooks in its body. A new write path is covered without anyone
   * remembering (rule 9).
   * ───────────────────────────────────────────────────────────────────────
   */
  const src = stripComments(read('tests/helpers/memory-db.mjs'));

  // The op each harness method stands in for. `save`/`insertMany` are document
  // middleware; the rest are query middleware under mongoose's own names.
  const ALIASES = {
    findByIdAndUpdate: 'findOneAndUpdate',
    findByIdAndDelete: 'findOneAndDelete',
  };
  /*
   * `bulkWrite` is EXCLUDED, and that is not an oversight being excused:
   * mongoose runs no middleware for it either, which is the documented gap
   * role.model.js records. A harness that fired hooks there would be kinder
   * than the driver and would hide the bug instead of reproducing it.
   */
  const EXCLUDED = new Set(['bulkWrite']);

  const defined = [
    ...[...src.matchAll(/Model\.(\w+)\s*=\s*(?:async\s*)?(?:function|\()/g)].map((m) => m[1]),
    ...[...src.matchAll(/Model\.prototype\.(\w+)\s*=/g)].map((m) => m[1]),
  ];
  if (defined.length < 10) return `only ${defined.length} harness methods parsed — the reader is wrong`;

  const writePaths = [...new Set(defined)]
    .filter((op) => !EXCLUDED.has(op))
    .filter((op) => ROLE_WRITE_OPS.includes(ALIASES[op] ?? op));
  if (!writePaths.length) return 'no write paths matched ROLE_WRITE_OPS — the intersection is wrong';

  /** The source of a harness method, from its assignment to the next one. */
  function bodyOf(op) {
    const at = src.search(new RegExp(`Model\\.(prototype\\.)?${op}\\s*=`));
    if (at === -1) return null;
    const rest = src.slice(at + 1);
    const nextAt = rest.search(/Model\.(prototype\.)?\w+\s*=/);
    return nextAt === -1 ? rest : rest.slice(0, nextAt);
  }

  /** The body of a named local function, e.g. `saveDocument`. */
  function localFn(name) {
    const at = src.search(new RegExp(`(async\\s+)?function\\s+${name}\\s*\\(`));
    if (at === -1) return '';
    const rest = src.slice(at);
    const open = rest.indexOf('{');
    let depth = 1;
    let i = open + 1;
    while (i < rest.length && depth > 0) {
      if (rest[i] === '{') depth += 1;
      else if (rest[i] === '}') depth -= 1;
      i += 1;
    }
    return rest.slice(open, i);
  }

  /*
   * ONE DELEGATION HOP, exactly as `tests/verify-audit.mjs` follows one hop for
   * audit coverage. `save` is `Model.prototype.save = () => saveDocument(this)`
   * and `findByIdAndUpdate` forwards to `findOneAndUpdate`, so a body-only
   * reader reported both as silent when the call sits one line away. Not
   * arbitrary depth: following the whole graph means the check passes whenever
   * `runPostHooks` is reachable from anywhere, which is every method here.
   */
  function firesPostHook(op, depth = 0) {
    const body = bodyOf(op);
    if (body === null) return false;
    if (/runPostHooks|execPost/.test(body)) return true;
    if (depth > 0) return false;

    // Delegation to another harness method.
    for (const m of body.matchAll(/Model\.(\w+)\s*\(/g)) {
      if (m[1] !== op && firesPostHook(m[1], depth + 1)) return true;
    }
    // Delegation to a named local function.
    for (const m of body.matchAll(/\b([a-z]\w*(?:Document|Sync|Doc))\s*\(/g)) {
      if (/runPostHooks|execPost/.test(localFn(m[1]))) return true;
    }
    return false;
  }

  const silent = writePaths.filter((op) => !firesPostHook(op));

  return silent.length === 0
    ? true
    : `${silent.join(', ')} mutate the store and fire no post hook — a Role write through `
      + 'them leaves the permission cache holding the pre-write set';
});

check('the harness runs pre hooks too, and says why', () => {
  // The half that was always there. Asserted so a refactor cannot drop it.
  const src = stripComments(read('tests/helpers/memory-db.mjs'));
  return /execPre\('save'/.test(src)
    ? true
    : 'the save path no longer runs pre-save middleware, so passwords would store unhashed';
});

check('REVERSE TEST: removing one post-hook call is caught', () => {
  const src = stripComments(read('tests/helpers/memory-db.mjs'));
  const mutated = src.replace(/await runPostHooks\(Model, 'save', doc\);/, '/* removed */');
  if (mutated === src) return 'the mutation changed nothing — the save path call has been renamed';

  const at = mutated.search(/Model\.prototype\.save\s*=/);
  const rest = mutated.slice(at + 1);
  const nextAt = rest.search(/Model\.(prototype\.)?\w+\s*=/);
  const body = nextAt === -1 ? rest : rest.slice(0, nextAt);
  /*
   * `save` delegates to `saveDocument`, so the check reads that function too —
   * which is the point of the reverse test: without it I would not have known
   * whether the body the check inspects is the body that holds the call.
   */
  const saveDocBody = mutated.slice(mutated.indexOf('async function saveDocument'), mutated.indexOf('Model.prototype.save'));
  return !/runPostHooks/.test(body + saveDocBody)
    ? true
    : 'the mutation did not remove the only post-hook call on the save path';
});

console.log('\nSafety');

await check('cached permission lists are frozen', async () => {
  /*
   * Without this, every caller shares one array and a single `push` poisons the
   * permission set for the whole process until the TTL expires. Nothing mutates
   * it today; the freeze means nothing can start to.
   */
  cache.resetPermissionCache();
  const granted = await auth.getPermissionsForRole(ROLES.HR_ADMIN);
  if (!Object.isFrozen(granted)) return 'the cached list is mutable';
  let threw = false;
  try { granted.push('forged.permission'); } catch { threw = true; }
  if (granted.includes('forged.permission')) return 'a permission was successfully pushed onto the cached list';
  return threw || 'the push was silently ignored rather than refused — acceptable, but assert it deliberately';
});

await check('Super Admin defaults are not returned by mutable reference', async () => {
  // Pre-existing exposure: the list came straight out of
  // DEFAULT_ROLE_PERMISSIONS, so a mutation corrupted the defaults process-wide.
  cache.resetPermissionCache();
  const granted = await auth.getPermissionsForRole(ROLES.SUPER_ADMIN);
  if (granted === DEFAULT_ROLE_PERMISSIONS[ROLES.SUPER_ADMIN]) {
    return 'the module-level defaults array is handed out directly';
  }
  return Object.isFrozen(granted) || 'the Super Admin list is mutable';
});

await check('an expired entry is re-read rather than served stale', async () => {
  cache.resetPermissionCache();
  await oneDashboardRequest(ROLES.HR_ADMIN);
  /* Age the entry past the TTL without waiting for it. */
  const realNow = Date.now;
  Date.now = () => realNow() + cache.TTL_MS + 1;
  try {
    const hits = await oneDashboardRequest(ROLES.HR_ADMIN);
    return hits === 1 || `${hits} query/queries after the TTL expired; the entry was served stale`;
  } finally {
    Date.now = realNow;
  }
});

check('the TTL is a backstop, not the mechanism', () => {
  // A long TTL with no explicit invalidation is the configuration that makes a
  // revoked permission keep working. Short, and cleared on every write.
  return cache.TTL_MS <= 60_000
    || `TTL is ${cache.TTL_MS}ms; a revoked permission could keep working that long if a write path ever missed`;
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
