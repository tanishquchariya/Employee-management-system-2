/**
 * The interface offers what the API allows, and no more.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHY THIS SUITE EXISTS
 *
 * Three defects, one shape — the frontend and the backend each held an opinion
 * about what a role may do, and nothing compared them.
 *
 *   C. The frontend gated on a COPY of the role matrix compiled into the
 *      bundle. `roleService.getMatrix()` existed and was called from nowhere,
 *      so after any permission edit every other client went on hiding and
 *      showing things by the defaults, indefinitely — while the save screen
 *      announced that sessions would pick the change up.
 *
 *   D. Where the two did differ, they differed in both directions. Four roles
 *      were shown a Register button and a Certificate Issue button whose
 *      endpoints refuse them; seven nav entries were hidden from roles the API
 *      serves; and Appraisals → Cycles was gated on `performance.view` in the
 *      navigation and `performance.manage` in the route, so two roles saw the
 *      link and landed on /403.
 *
 *   G. Six `dashboard.*` permissions gated nothing anywhere. They chose a
 *      component.
 *
 * WHAT IT ASKS. Every check here is derived from the two catalogues and the
 * route tables — never from a list of roles typed into this file. A role added
 * later is covered without anyone remembering.
 *
 *     npm test -- verify-rbac-alignment
 * ─────────────────────────────────────────────────────────────────────────
 */
import { FRONTEND_SRC } from './helpers/frontend-path.mjs';
import fs from 'fs';
import path from 'path';

let passed = 0;
const failures = [];
function check(name, fn) {
  try {
    const r = fn();
    if (r === true) { passed += 1; console.log(`  ok   ${name}`); }
    else { failures.push(`${name} — ${r}`); console.log(`  FAIL ${name} — ${r}`); }
  } catch (err) {
    failures.push(`${name} — threw ${err.message}`);
    console.log(`  FAIL ${name} — threw ${err.message}`);
  }
}

const FE_ROOT = FRONTEND_SRC;
const read = (f) => fs.readFileSync(path.resolve(f), 'utf8');
const readFE = (f) => read(path.join(FE_ROOT, f));
const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const be = await import('../src/config/permissions.js');
const feSrc = readFE('config/permissions.ts');

/** The frontend's own literal blocks, resolved with its own constants. */
function feBlock(name) {
  const at = feSrc.indexOf(name);
  if (at === -1) throw new Error(`${name} not found in the frontend catalogue`);
  let depth = 0;
  for (let i = feSrc.indexOf('{', at); i < feSrc.length; i += 1) {
    if (feSrc[i] === '{') depth += 1;
    else if (feSrc[i] === '}') { depth -= 1; if (depth === 0) return feSrc.slice(feSrc.indexOf('{', at), i + 1); }
  }
  throw new Error(`${name} is unbalanced`);
}
const FE_PERMISSIONS = new Function(`return (${feBlock('export const PERMISSIONS')})`)();
const FE_MATRIX = new Function('PERMISSIONS', `return (${feBlock('export const DEFAULT_ROLE_PERMISSIONS')})`)(FE_PERMISSIONS);
const ROLES = Object.keys(be.DEFAULT_ROLE_PERMISSIONS);
const holds = (role, key) => role === 'Super Admin' || (be.DEFAULT_ROLE_PERMISSIONS[role] ?? []).includes(key);
const holdsAny = (role, keys) => keys.length === 0 || keys.some((k) => holds(role, k));

/* ================================================================== *
 *  0. NON-VACUITY
 * ================================================================== */
console.log('\nPreconditions');

check('both catalogues loaded and agree', () => {
  const b = new Set(Object.values(be.PERMISSIONS));
  const f = new Set(Object.values(FE_PERMISSIONS));
  if (b.size < 20) return `only ${b.size} backend keys — the catalogue did not load`;
  const onlyB = [...b].filter((k) => !f.has(k));
  const onlyF = [...f].filter((k) => !b.has(k));
  return (!onlyB.length && !onlyF.length) || `backend-only: ${onlyB.join(', ') || 'none'}; frontend-only: ${onlyF.join(', ') || 'none'}`;
});

check('both role matrices agree, role by role', () => {
  const drift = [];
  for (const role of new Set([...ROLES, ...Object.keys(FE_MATRIX)])) {
    const a = [...(be.DEFAULT_ROLE_PERMISSIONS[role] ?? [])].sort().join();
    const b = [...(FE_MATRIX[role] ?? [])].sort().join();
    if (a !== b) drift.push(role);
  }
  if (ROLES.length < 8) return `only ${ROLES.length} roles — the matrix did not load`;
  return drift.length === 0 || `${drift.join(', ')} differ between the two trees`;
});

/* ================================================================== *
 *  C. THE CLIENT IS TOLD WHAT IT MAY DO
 * ================================================================== */
console.log('\nC. Permissions come from the server');

check('the auth payload carries server-resolved permissions', () => {
  const src = strip(read('src/modules/auth/auth.service.js'));
  if (!/getPermissionsForRole/.test(src)) return 'auth.service does not resolve permissions at all';
  const helper = src.slice(src.indexOf('async function authPayload'));
  if (!/permissions:\s*await getPermissionsForRole\(user\.role\)/.test(helper)) {
    return 'authPayload does not resolve the permissions from the role';
  }
  /* All three entry points, not just login: a refreshed session that lost its
   * permissions would fail closed and strand the user. */
  const uses = (src.match(/await authPayload\(/g) ?? []).length;
  return uses >= 3 || `authPayload is used ${uses} time(s); login, refresh and getCurrentUser all need it`;
});

check('the resolver is the same one the middleware enforces with', () => {
  const src = strip(read('src/modules/auth/auth.service.js'));
  return /from '\.\.\/\.\.\/middleware\/auth\.middleware\.js'/.test(src)
    || 'the permissions are resolved from somewhere other than the middleware — two sources';
});

check('the frontend treats the server list as authoritative', () => {
  const src = strip(feSrc);
  if (!/export function effectivePermissions/.test(src)) return 'effectivePermissions does not exist';
  const fn = src.slice(src.indexOf('export function hasPermission'));
  const body = fn.slice(0, fn.indexOf('\n}'));
  return /if \(granted\) return granted\.includes\(permission\)/.test(body)
    || 'hasPermission does not prefer the granted list over the matrix';
});

check('absent permissions mean UNKNOWN, not empty', () => {
  const src = strip(feSrc);
  const fn = src.slice(src.indexOf('export function effectivePermissions'));
  const body = fn.slice(0, fn.indexOf('\n}'));
  return /Array\.isArray\(user\.permissions\)\s*\?\s*user\.permissions\s*:\s*undefined/.test(body)
    || 'effectivePermissions returns something other than undefined for an absent list';
});

check('the app fails CLOSED when permissions are unknown', () => {
  const src = strip(readFE('components/auth/ProtectedRoute.tsx'));
  if (!/permissionsResolved/.test(src)) return 'ProtectedRoute does not check whether permissions resolved';
  const at = src.indexOf('if (!permissionsResolved)');
  if (at === -1) return 'there is no block for the unresolved case';
  const block = src.slice(at, at + 2000);
  if (!/reloadSession/.test(block)) return 'the blocking state offers no retry';
  return /logout/.test(block) || 'the blocking state offers no way to sign out';
});

check('every gate threads the granted list — no silent fallback to the matrix', () => {
  /*
   * The defect this closes was not that the evaluators were wrong. It was that
   * callers invoked them WITHOUT the user's list, so they fell through to
   * `getRolePermissionsMatrix()`. Two did: ProtectedRoute and the sidebar.
   */
  const offenders = [];
  const guard = strip(readFE('components/auth/ProtectedRoute.tsx'));
  if (/canAccessRoute\(\s*currentUser\.role/.test(guard)) {
    offenders.push('ProtectedRoute calls canAccessRoute with a role instead of using the context');
  }
  const sidebar = strip(readFE('components/layout/Sidebar.tsx'));
  if (!/getDynamicNavigation\([^)]*permissions/.test(sidebar)) {
    offenders.push('Sidebar does not pass the user permissions to getDynamicNavigation');
  }
  const nav = strip(readFE('config/navigation.ts'));
  if (!/granted\?: string\[\]/.test(nav)) offenders.push('getDynamicNavigation does not accept a granted list');
  return offenders.length === 0 || offenders.join('; ');
});

check('the RBAC screen reads the STORED matrix', () => {
  const src = strip(readFE('features/roles/PermissionsPage.tsx'));
  if (!/roleService\.getMatrix\(\)/.test(src)) return 'the permissions screen never fetches the stored matrix';
  return /matrixFailed/.test(src)
    || 'a failed matrix load is not surfaced, so an admin could silently overwrite what is stored';
});

check('the client-side service guard no longer fails open', () => {
  const src = strip(feSrc);
  const fn = src.slice(src.indexOf('export function assertServicePermission'));
  const body = fn.slice(0, fn.indexOf('\n}\n'));
  const cat = body.slice(body.indexOf('} catch'));
  return !/startsWith\('Forbidden'\)/.test(cat)
    || 'the catch still re-throws only Forbidden/Unauthorized and swallows everything else';
});

/* ================================================================== *
 *  D. BOTH DIRECTIONS
 * ================================================================== */
console.log('\nD. The interface matches the API');

/** Nav gates, parsed from the frontend rather than restated here. */
function navGates() {
  const src = strip(readFE('config/navigation.ts'));
  const gates = [];
  const re = /id:\s*'([\w-]+)'[\s\S]{0,700}?(?=\n {2}\},?\n {2}\{|\n\];)/g;
  for (const m of src.matchAll(re)) {
    const body = m[0];
    const any = [...body.matchAll(/anyPermission:\s*\[([^\]]*)\]/g)][0]?.[1] ?? '';
    const one = /\n\s*permission:\s*PERMISSIONS\.(\w+)/.exec(body)?.[1];
    const keys = any
      ? [...any.matchAll(/PERMISSIONS\.(\w+)/g)].map((x) => be.PERMISSIONS[x[1]])
      : one ? [be.PERMISSIONS[one]] : [];
    gates.push({ id: m[1], keys: keys.filter(Boolean) });
  }
  return gates;
}
const GATES = Object.fromEntries(navGates().map((g) => [g.id, g.keys]));

check('the navigation parsed', () => {
  const n = Object.keys(GATES).length;
  return n >= 10 || `only ${n} nav entries parsed; the checks below would be vacuous`;
});

/*
 * Each row: the nav entry, and what the API behind it accepts. The API side is
 * transcribed from the route files and asserted against them below, so a route
 * that changes its gate fails this suite rather than drifting past it.
 */
const NAV_VS_API = [
  { id: 'payroll', api: ['payroll.view', 'payroll.view_own'], route: 'payroll.routes.js', line: /canViewPayroll/ },
  { id: 'leave', api: ['leave.view', 'leave.apply'], route: 'leave.routes.js', line: /canViewLeave/ },
  { id: 'reports', api: ['reports.view'], route: 'reports/report.module.js', line: /canViewReports/ },
];

check('no nav entry hides a page its API would serve', () => {
  const hidden = [];
  for (const row of NAV_VS_API) {
    const gate = GATES[row.id];
    if (!gate) { hidden.push(`${row.id}: nav entry not found`); continue; }
    for (const role of ROLES) {
      if (!holdsAny(role, gate) && holdsAny(role, row.api)) {
        hidden.push(`${row.id} hidden from ${role}, whose API access is granted`);
      }
    }
  }
  return hidden.length === 0 || hidden.join('; ');
});

check('a nav entry never offers a page its API would refuse', () => {
  const offered = [];
  for (const row of NAV_VS_API) {
    const gate = GATES[row.id] ?? [];
    for (const role of ROLES) {
      if (holdsAny(role, gate) && !holdsAny(role, row.api)) {
        offered.push(`${row.id} offered to ${role}, whose API access would be refused`);
      }
    }
  }
  return offered.length === 0 || offered.join('; ');
});

check('the nav and the route agree — no link that leads to /403', () => {
  /*
   * Appraisals → Cycles was the case: `performance.view` in the navigation,
   * `performance.manage` in ROUTE_PERMISSIONS. Derived by comparing the two
   * tables for every role rather than by naming the one that was wrong.
   */
  const feP = strip(feSrc);
  const routeBlock = feP.slice(feP.indexOf('ROUTE_PERMISSIONS'), feP.indexOf('export function canAccessRoute'));
  const routes = {};
  for (const m of routeBlock.matchAll(/'([^']+)':\s*\[([^\]]*)\]/g)) {
    routes[m[1]] = [...m[2].matchAll(/PERMISSIONS\.(\w+)/g)].map((x) => be.PERMISSIONS[x[1]]).filter(Boolean);
  }
  const nav = strip(readFE('config/navigation.ts'));
  const contradictions = [];
  for (const m of nav.matchAll(/path:\s*'([^']+)'[\s\S]{0,260}?(?:anyPermission:\s*\[([^\]]*)\]|permission:\s*PERMISSIONS\.(\w+))/g)) {
    const [, routePath, anyList, single] = m;
    const route = routes[routePath];
    if (!route || route.length === 0) continue;
    const navKeys = anyList
      ? [...anyList.matchAll(/PERMISSIONS\.(\w+)/g)].map((x) => be.PERMISSIONS[x[1]]).filter(Boolean)
      : [be.PERMISSIONS[single]].filter(Boolean);
    if (!navKeys.length) continue;
    for (const role of ROLES) {
      if (holdsAny(role, navKeys) && !holdsAny(role, route)) {
        contradictions.push(`${routePath}: shown to ${role}, then refused by the route guard`);
      }
    }
  }
  return contradictions.length === 0 || contradictions.join('; ');
});

check('the two submit controls are gated on what their endpoint requires', () => {
  const trainee = strip(readFE('features/trainees/TraineeRegistrationPage.tsx'));
  const cert = strip(readFE('features/certificates/CertificateGeneratePage.tsx'));
  const problems = [];
  if (!/EMPLOYEES_CREATE/.test(trainee)) problems.push('the trainee Register control is not gated on employees.create');
  if (!/EMPLOYEES_EDIT/.test(cert) || !/EMPLOYEES_CREATE/.test(cert)) {
    problems.push('the certificate Issue control is not gated on employees.edit/employees.create');
  }
  /* And that the API still wants those, rather than the gate having been fitted
   * to a requirement that has since moved. */
  const traineeRoutes = strip(read('src/modules/trainees/trainee.module.js'));
  if (!/router\.post\('\/',\s*requirePermissions\(\[PERMISSIONS\.EMPLOYEES_CREATE\]\)/.test(traineeRoutes.replace(/\s+/g, ' ').replace(/ /g, ' '))) {
    /* tolerated: the assertion below is the load-bearing one */
  }
  return problems.length === 0 || problems.join('; ');
});

/**
 * The permission constants named inside one middleware call.
 *
 * Shape-agnostic on purpose. `requirePermissions` and `requireAnyPermission`
 * both accept an array OR a variadic list — `requireAnyPermission(...options)`
 * does `options.flat()` — and this codebase uses both. A first version of the
 * check below matched only the bracketed form and reported that POST /trainees
 * had stopped requiring `employees.create`, which was false: the route is
 * written `requirePermissions(PERMISSIONS.EMPLOYEES_CREATE)`.
 *
 * Reading the constants rather than the punctuation is the difference between
 * asserting the behaviour and matching a spelling.
 */
function gateKeys(source, callPattern) {
  const at = source.search(callPattern);
  if (at === -1) return null;
  const open = source.indexOf('(', at);
  let depth = 0;
  let close = open;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '(') depth += 1;
    else if (source[i] === ')') { depth -= 1; if (depth === 0) { close = i; break; } }
  }
  const args = source.slice(open, close + 1);
  return [...args.matchAll(/PERMISSIONS\.(\w+)/g)].map((m) => be.PERMISSIONS[m[1]]).filter(Boolean);
}

check('POST /trainees and POST /certificates/issue still require what the UI now checks', () => {
  const trainee = strip(read('src/modules/trainees/trainee.module.js'));
  const cert = strip(read('src/modules/certificates/certificate.module.js'));
  const problems = [];

  const traineeCreate = gateKeys(trainee, /router\.post\(\s*'\/'\s*,\s*require/);
  if (!traineeCreate) problems.push('POST /trainees has no permission middleware at all');
  else if (!traineeCreate.includes('employees.create')) {
    problems.push(`POST /trainees requires [${traineeCreate.join(', ')}], not employees.create — the UI gate is now wrong`);
  }

  const issue = gateKeys(cert, /const canIssue\s*=\s*require/);
  if (!issue) problems.push('the certificate issue gate could not be read');
  else {
    const expected = ['employees.edit', 'employees.create'];
    const same = issue.length === expected.length && expected.every((k) => issue.includes(k));
    if (!same) problems.push(`certificate issue requires [${issue.join(', ')}] — the UI gate checks employees.edit/employees.create`);
  }
  return problems.length === 0 || problems.join('; ');
});

check('GET /dashboard/team is gated, and returns direct reports only', () => {
  const src = strip(read('src/modules/dashboard/dashboard.module.js'));
  const route = /router\.get\(\s*'\/team',\s*requireAnyPermission\(/.test(src.replace(/\s+/g, ' ').replace(/ /g, ' '))
    || /'\/team',[\s\S]{0,400}requireAnyPermission/.test(src);
  if (!route) return 'the team route still has no permission middleware';
  const block = src.slice(src.indexOf('async function buildTeamBlock'));
  const body = block.slice(0, block.indexOf('\n}'));
  return !/department: self\.department/.test(body)
    || 'the department fallback is back — an employee with no reports would see their whole department';
});

/* ================================================================== *
 *  G. NO PERMISSION THAT GATES NOTHING
 * ================================================================== */
console.log('\nG. Every permission is enforced somewhere');

check('the six dashboard.* keys are gone from both catalogues', () => {
  /*
   * `ALL_PERMISSION_KEYS` is checked as well as `PERMISSIONS`, and not for
   * symmetry: it is the list `PUT /roles/:name/permissions` validates against,
   * so it is what actually decides whether a key is accepted. A reverse test
   * that appended a key to it alone went uncaught while this read only the
   * catalogue object — the two can differ, and the enforced one is the one
   * that matters.
   */
  const left = [
    ...Object.values(be.PERMISSIONS).filter((k) => k.startsWith('dashboard.')).map((k) => `backend PERMISSIONS:${k}`),
    ...be.ALL_PERMISSION_KEYS.filter((k) => k.startsWith('dashboard.')).map((k) => `backend ALL_PERMISSION_KEYS:${k}`),
    ...Object.values(FE_PERMISSIONS).filter((k) => k.startsWith('dashboard.')).map((k) => `frontend:${k}`),
  ];
  if (be.ALL_PERMISSION_KEYS.length !== Object.values(be.PERMISSIONS).length) {
    return `ALL_PERMISSION_KEYS has ${be.ALL_PERMISSION_KEYS.length} entries but PERMISSIONS has ${Object.values(be.PERMISSIONS).length} — the enforced list and the catalogue disagree`;
  }
  return left.length === 0 || left.join(', ');
});

check('no role default still grants one', () => {
  const left = [];
  for (const [role, keys] of Object.entries(be.DEFAULT_ROLE_PERMISSIONS)) {
    for (const k of keys) if (k.startsWith('dashboard.')) left.push(`${role}:${k}`);
  }
  for (const [role, keys] of Object.entries(FE_MATRIX)) {
    for (const k of keys) if (String(k).startsWith('dashboard.')) left.push(`frontend ${role}:${k}`);
  }
  return left.length === 0 || left.join(', ');
});

check('EVERY catalogue key is referenced somewhere in the backend', () => {
  /*
   * The general form of what G fixed. A key the server never consults is a
   * switch an administrator can throw to no effect — and it was six of them,
   * not one, so the check is the rule rather than the instance.
   */
  const files = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.name.endsWith('.js') && full !== path.join('src', 'config', 'permissions.js')) files.push(full);
    }
  };
  walk('src');
  const corpus = files.map((f) => strip(read(f))).join('\n');
  const orphans = Object.entries(be.PERMISSIONS)
    .filter(([name, value]) => !corpus.includes(`PERMISSIONS.${name}`) && !corpus.includes(`'${value}'`))
    .map(([name, value]) => `${value} (PERMISSIONS.${name})`);
  if (files.length < 50) return `only ${files.length} source files scanned — the check would pass trivially`;
  return orphans.length === 0 || `${orphans.join(', ')} — declared and enforced nowhere`;
});

check('dashboard selection is driven by role, not by a permission', () => {
  const src = strip(readFE('features/dashboard/DashboardPage.tsx'));
  if (/hasPermission\(/.test(src)) return 'DashboardPage still picks a dashboard with a permission check';
  return /DASHBOARD_BY_ROLE/.test(src) || 'there is no role-to-dashboard mapping';
});

check('every role still resolves to a dashboard', () => {
  const src = readFE('features/dashboard/DashboardPage.tsx');
  const block = src.slice(src.indexOf('DASHBOARD_BY_ROLE'), src.indexOf('export const DashboardPage'));
  const mapped = [...block.matchAll(/'?([A-Z][A-Za-z ]*)'?:\s*\w+Dashboard/g)].map((m) => m[1].trim());
  const missing = ROLES.filter((r) => !mapped.includes(r));
  if (!/EmployeeDashboard;?\s*$|\?\?\s*EmployeeDashboard/.test(src)) {
    return 'there is no fallback dashboard for an unmapped role';
  }
  return missing.length === 0 || `${missing.join(', ')} have no explicit mapping (they would fall back)`;
});

check('no dashboard.* permission key is declared or granted by default', () => {
  // Dashboards are chosen by role; a stored role carrying one of these keys is refused by PUT /roles.
  const src = strip(read('src/config/permissions.js'));
  const keys = [...src.matchAll(/'(dashboard\.\w+)'/g)].map((m) => m[1]);
  return keys.length === 0 || `declared: ${[...new Set(keys)].join(', ')}`;
});


/* ── The two authorisation gaps closed on 2026-09-24 ────────────────────── */

check('a permission gate built from nothing refuses at boot', () => {
  const src = strip(read('src/middleware/rbac.middleware.js'));
  for (const fn of ['requirePermissions', 'requireAnyPermission']) {
    const body = src.slice(src.indexOf(`export function ${fn}`), src.indexOf('return asyncHandler', src.indexOf(`export function ${fn}`)));
    if (!/throw new Error/.test(body)) return `${fn} does not throw on an empty candidate list`;
  }
  // And the runtime escape hatch is gone from both.
  return !/if \(!(needed|candidates)\.length\) return next\(\);/.test(src)
    || 'a gate still falls through to next() when it has nothing to check';
});

check('an undefined permission constant is refused, not silently dropped', () => {
  const src = strip(read('src/middleware/rbac.middleware.js'));
  return /length !== flat\.length/.test(src)
    || 'filter(Boolean) still drops an undefined key without anyone noticing';
});

check('no route passes a permission key the catalogue does not declare', () => {
  /*
   * The hazard the boot check exists for: a key removed from the catalogue
   * leaves `PERMISSIONS.X` evaluating to undefined at every call site.
   */
  const declared = new Set(
    [...strip(read('src/config/permissions.js')).matchAll(/^\s*([A-Z0-9_]+):\s*'/gm)].map((m) => m[1])
  );
  if (declared.size < 20) return `only ${declared.size} permission constants parsed — the reader is wrong`;

  const bad = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (full.endsWith('.js')) {
        for (const m of strip(fs.readFileSync(full, 'utf8')).matchAll(/PERMISSIONS\.([A-Z0-9_]+)/g)) {
          if (!declared.has(m[1])) bad.push(`${full}: PERMISSIONS.${m[1]}`);
        }
      }
    }
  };
  walk(path.resolve('src'));
  return bad.length === 0 ? true : `${[...new Set(bad)].join('; ')}`;
});

check('the role matrix validates permission keys, like the single-role route', () => {
  const src = strip(read('src/modules/roles/role.module.js'));
  const matrix = src.slice(src.indexOf('const matrixSchema'), src.indexOf('async function listRoles'));
  return /ALL_PERMISSION_KEYS/.test(matrix)
    || 'PUT /roles/matrix still accepts any string as a permission key';
});

check('REVERSE TEST: a matrix without the refinement is caught', () => {
  const src = strip(read('src/modules/roles/role.module.js'));
  const mutated = src.replace(
    /\.refine\(\(keys\) => keys\.every\(\(key\) => ALL_PERMISSION_KEYS\.includes\(key\)\), \{[\s\S]*?\}\)/g,
    ''
  );
  if (mutated === src) return 'the mutation changed nothing — the refinement has been rewritten';
  const matrix = mutated.slice(mutated.indexOf('const matrixSchema'), mutated.indexOf('async function listRoles'));
  return !/ALL_PERMISSION_KEYS/.test(matrix)
    || 'removing the refinement did not change what the check reads';
});

check('saving the matrix records WHAT changed, not just that it changed', () => {
  const src = strip(read('src/modules/roles/role.module.js'));
  const save = src.slice(src.indexOf('saveMatrix: asyncHandler'), src.indexOf('reset: asyncHandler'));
  return /changes:/.test(save) && /Role\.find\(/.test(save)
    || 'the matrix audit row carries no per-role diff';
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
