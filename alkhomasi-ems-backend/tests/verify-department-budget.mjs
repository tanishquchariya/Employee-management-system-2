/**
 * Department budget visibility.
 *
 * Budget, spend and utilisation go to `departments.manage` and
 * `employees.view_salary` holders, and to a department's own head for that
 * department only. Everyone else receives the department with the budget
 * fields ABSENT (not 0, not null). A department created without a budget
 * stores null ("not set"), never 0.
 *
 *   NODE_ENV=test node tests/verify-department-budget.mjs
 */
import '../src/models/index.js';
import { installMemoryDatabase } from './helpers/memory-db.mjs';

installMemoryDatabase();

const { createApp } = await import('../src/app.js');
const { setupAndLoadDemo: runSeed } = await import('../src/seed/seed.js');
const { Department } = await import('../src/models/index.js');
const { renderReport, sectionsForReportType } = await import('../src/modules/reports/reportExport.js');

class SeedDone extends Error {}
const realExit = process.exit.bind(process);
process.exit = () => { throw new SeedDone(); };
try { await runSeed(); } catch (e) { if (!(e instanceof SeedDone)) throw e; }
process.exit = realExit;

const app = createApp();
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const BASE = `http://127.0.0.1:${server.address().port}/api/v1`;

let passed = 0;
let failed = 0;
const failures = [];
function record(name, ok, detail = '') {
  if (ok) { passed += 1; console.log(`  PASS  ${name}`); }
  else { failed += 1; failures.push(`${name} — ${detail}`); console.log(`  FAIL  ${name}\n        ${detail}`); }
}
function section(t) { console.log(`\n=== ${t} ===`); }

async function call(method, path, token, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed };
}
async function login(email, password = 'Password@123') {
  const r = await call('POST', '/auth/login', null, { email, password });
  return r.body?.data?.accessToken;
}

const DEPT_BUDGET_KEYS = ['annualBudget', 'spentBudget', 'budgetBreakdown', 'monthlyBudgetHistory'];
const ANALYTICS_BUDGET_KEYS = ['totalBudget', 'totalSpent', 'budgetUtilizationPct', 'budgetByCategory', 'monthlyBudgetHistory'];
const leaked = (obj, keys) => keys.filter((k) => obj && k in obj);
/** Every key anywhere in a JSON value that names a budget or spend figure. */
function budgetKeysDeep(value, path = '') {
  if (Array.isArray(value)) return value.flatMap((v, i) => budgetKeysDeep(v, `${path}[${i}]`));
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([k, v]) => [
    ...(/budget|spent|utili[sz]ation/i.test(k) ? [`${path}.${k}`] : []),
    ...budgetKeysDeep(v, `${path}.${k}`),
  ]);
}

const tokens = {
  superAdmin: await login('eleanor.vance@company.com'),
  hrAdmin: await login('marcus.sterling@company.com'),
  hrExecutive: await login('ethan.wright@company.com'),
  head: await login('sophia.chen@company.com'),        // Department Manager, heads Engineering
  payroll: await login('rachel.green@company.com'),
  teamLead: await login('lucas.moreno@company.com'),
  employee: await login('david.kim@company.com'),
  guest: await login('alex.rivera@guest.com'),
};
record('Every role logs in (non-vacuity)', Object.values(tokens).every(Boolean),
  Object.entries(tokens).filter(([, t]) => !t).map(([k]) => k).join(', '));

const SA = tokens.superAdmin;
const departments = (await call('GET', '/departments', SA)).body?.data ?? [];
const engineering = departments.find((d) => d.name === 'Engineering');
const other = departments.find((d) => d.name !== 'Engineering' && typeof d.annualBudget === 'number' && d.annualBudget > 0);
record('Seed has budgeted departments to test against',
  typeof engineering?.annualBudget === 'number' && engineering.annualBudget > 0 && Boolean(other));

// ---------------------------------------------------------------- non-entitled
section('Guest / Employee / Team Lead / HR Executive get no budget fields');

for (const role of ['guest', 'employee', 'teamLead', 'hrExecutive']) {
  const token = tokens[role];
  const list = await call('GET', '/departments', token);
  const rows = list.body?.data ?? [];
  record(`${role}: list 200 with rows`, list.status === 200 && rows.length === departments.length, `status ${list.status}`);
  record(`${role}: no budget field on any list row`,
    rows.every((d) => leaked(d, DEPT_BUDGET_KEYS).length === 0),
    JSON.stringify(rows.map((d) => leaked(d, DEPT_BUDGET_KEYS)).find((l) => l.length)));
  record(`${role}: list rows keep the directory fields`,
    rows.every((d) => d.name && d.code && 'headName' in d && 'location' in d && typeof d.employeeCount === 'number'
      && 'description' in d));

  const one = await call('GET', `/departments/${engineering.id}`, token);
  record(`${role}: get has no budget field`, one.status === 200 && leaked(one.body?.data, DEPT_BUDGET_KEYS).length === 0,
    `status ${one.status} ${leaked(one.body?.data, DEPT_BUDGET_KEYS)}`);

  const analytics = await call('GET', `/departments/${engineering.id}/analytics`, token);
  record(`${role}: analytics has no budget field`,
    analytics.status === 200 && leaked(analytics.body?.data, ANALYTICS_BUDGET_KEYS).length === 0
      && budgetKeysDeep(analytics.body?.data).length === 0,
    `status ${analytics.status} ${budgetKeysDeep(analytics.body?.data).join(', ')}`);

  const sorted = await call('GET', '/departments?sortBy=annualBudget&sortOrder=desc', token);
  record(`${role}: sort by budget refused (403)`, sorted.status === 403, `got ${sorted.status}`);

  const dash = await call('GET', '/dashboard', token);
  record(`${role}: dashboard has no department budget block`,
    dash.status === 200 && !('departmentAnalytics' in (dash.body?.data ?? {})) && budgetKeysDeep(dash.body?.data).length === 0,
    `status ${dash.status} ${budgetKeysDeep(dash.body?.data).slice(0, 5).join(', ')}`);

  const search = await call('GET', '/dashboard/search?q=Eng', token);
  record(`${role}: global search carries no budget`, budgetKeysDeep(search.body?.data).length === 0);

  const reports = await call('GET', '/reports/data', token);
  record(`${role}: report bundle carries no budget (${reports.status})`,
    [200, 403].includes(reports.status) && budgetKeysDeep(reports.body?.data).length === 0,
    budgetKeysDeep(reports.body?.data).slice(0, 5).join(', '));
}

// ---------------------------------------------------------------- department head
section('A department head sees their own department\'s budget only');

const headList = (await call('GET', '/departments', tokens.head)).body?.data ?? [];
const headEng = headList.find((d) => d.id === engineering.id);
const headOther = headList.find((d) => d.id === other.id);
record('Head sees own department budget on the list', headEng?.annualBudget === engineering.annualBudget
  && headEng?.spentBudget === engineering.spentBudget, JSON.stringify({ a: headEng?.annualBudget }));
record('Head sees no budget for another department on the list', leaked(headOther, DEPT_BUDGET_KEYS).length === 0,
  leaked(headOther, DEPT_BUDGET_KEYS).join(', '));
record('Head: no other department carries budget fields',
  headList.filter((d) => d.id !== engineering.id).every((d) => leaked(d, DEPT_BUDGET_KEYS).length === 0));
const headGetOwn = (await call('GET', `/departments/${engineering.id}`, tokens.head)).body?.data;
record('Head: get own department includes budget', headGetOwn?.annualBudget === engineering.annualBudget);
const headGetOther = (await call('GET', `/departments/${other.id}`, tokens.head)).body?.data;
record('Head: get other department omits budget', headGetOther && leaked(headGetOther, DEPT_BUDGET_KEYS).length === 0);
const headAnOwn = (await call('GET', `/departments/${engineering.id}/analytics`, tokens.head)).body?.data;
record('Head: own analytics carry budget figures',
  headAnOwn?.totalBudget === engineering.annualBudget && typeof headAnOwn?.budgetUtilizationPct === 'number',
  JSON.stringify({ t: headAnOwn?.totalBudget, u: headAnOwn?.budgetUtilizationPct }));
const headAnOther = (await call('GET', `/departments/${other.id}/analytics`, tokens.head)).body?.data;
record('Head: other department analytics carry no budget', headAnOther && budgetKeysDeep(headAnOther).length === 0,
  budgetKeysDeep(headAnOther).join(', '));
const headSort = await call('GET', '/departments?sortBy=annualBudget', tokens.head);
record('Head: sort by budget across departments refused (403)', headSort.status === 403, `got ${headSort.status}`);
const headDash = (await call('GET', '/dashboard', tokens.head)).body?.data ?? {};
const headRows = headDash.departmentAnalytics ?? [];
record('Head: dashboard department block holds only their own department',
  headRows.length === 1 && headRows[0].id === engineering.id && headRows[0].budget !== '—',
  JSON.stringify(headRows.map((r) => r.name)));
record('Head: dashboard rows carry no internal head id', headRows.every((r) => !('headId' in r)));

// ---------------------------------------------------------------- entitled
section('HR Admin, Payroll Manager and Super Admin see every budget');

for (const role of ['hrAdmin', 'payroll', 'superAdmin']) {
  const rows = (await call('GET', '/departments', tokens[role])).body?.data ?? [];
  record(`${role}: every list row carries annualBudget/spentBudget`,
    rows.length === departments.length && rows.every((d) => 'annualBudget' in d && 'spentBudget' in d));
  const an = (await call('GET', `/departments/${other.id}/analytics`, tokens[role])).body?.data;
  record(`${role}: analytics for a department they do not head carry budget`, an?.totalBudget === other.annualBudget);
  const sorted = await call('GET', '/departments?sortBy=annualBudget&sortOrder=desc', tokens[role]);
  const budgets = (sorted.body?.data ?? []).map((d) => d.annualBudget ?? -1);
  record(`${role}: sort by budget allowed and ordered`,
    sorted.status === 200 && budgets.every((b, i) => i === 0 || budgets[i - 1] >= b), `status ${sorted.status}`);
  const dash = (await call('GET', '/dashboard', tokens[role])).body?.data ?? {};
  record(`${role}: dashboard department block lists every active department`,
    Array.isArray(dash.departmentAnalytics) && dash.departmentAnalytics.length === departments.filter((d) => d.status === 'Active').length,
    `${dash.departmentAnalytics?.length}`);
}

// ---------------------------------------------------------------- not set
section('A department created without a budget stores null, not 0');

const created = await call('POST', '/departments', SA, { name: 'Budgetless Unit', code: 'BLU' });
record('Create without budget → 201', created.status === 201, `got ${created.status}: ${created.body?.message}`);
const createdId = created.body?.data?.id;
const stored = await Department.findById(createdId).lean();
record('Stored annualBudget is null', stored?.annualBudget === null, String(stored?.annualBudget));
record('Stored spentBudget is null', stored?.spentBudget === null, String(stored?.spentBudget));
record('Response reports annualBudget null', created.body?.data?.annualBudget === null);
const blankBudget = await call('POST', '/departments', SA, { name: 'Blank Budget Unit', code: 'BBU', annualBudget: '' });
const blankStored = await Department.findById(blankBudget.body?.data?.id).lean();
record('A blank budget is stored as null too', blankBudget.status === 201 && blankStored?.annualBudget === null,
  `${blankBudget.status} ${blankStored?.annualBudget}`);
const zero = await call('POST', '/departments', SA, { name: 'Zero Budget Unit', code: 'ZBU', annualBudget: 0, spentBudget: 0 });
const zeroStored = await Department.findById(zero.body?.data?.id).lean();
record('An explicit 0 budget is kept as 0', zeroStored?.annualBudget === 0, String(zeroStored?.annualBudget));
const createdAn = (await call('GET', `/departments/${createdId}/analytics`, tokens.hrAdmin)).body?.data;
record('Analytics for an unset budget: totals and utilisation null (not 0)',
  createdAn?.totalBudget === null && createdAn?.totalSpent === null && createdAn?.budgetUtilizationPct === null,
  JSON.stringify({ t: createdAn?.totalBudget, s: createdAn?.totalSpent, u: createdAn?.budgetUtilizationPct }));
const sortedWithNull = await call('GET', '/departments?sortBy=annualBudget&sortOrder=asc', tokens.hrAdmin);
record('Sort by budget still works with unset budgets present', sortedWithNull.status === 200);
await Department.updateOne({ _id: createdId }, { $set: { status: 'Active' } });
const saDash = (await call('GET', '/dashboard', SA)).body?.data ?? {};
const unsetRow = (saDash.departmentAnalytics ?? []).find((r) => r.id === String(createdId));
record('Dashboard shows an unset budget as missing, not ₹0 or 0%',
  unsetRow && unsetRow.budget === '—' && unsetRow.utilization === '—' && unsetRow.status === 'Not set',
  JSON.stringify(unsetRow));

// ---------------------------------------------------------------- scheduled export
section('Scheduled department reports (owner permissions) carry no budget');

const sections = sectionsForReportType('department') ?? [];
const employeeBundle = (await call('GET', '/reports/data', tokens.teamLead)).body?.data;
const visible = sections.filter((s) => employeeBundle?.sections?.includes(s));
record('Team Lead can build the department report (non-vacuity)', visible.length > 0, JSON.stringify(employeeBundle?.sections));
const csv = await renderReport({ format: 'CSV', name: 'Departments', bundle: employeeBundle, sections: visible, ownerName: 'Lucas' });
const csvText = Buffer.isBuffer(csv.content) ? csv.content.toString('utf8') : String(csv.content ?? '');
record('Rendered CSV has no budget column', csvText.length > 0 && !/budget|spent/i.test(csvText), csvText.slice(0, 200));

console.log(`\n${'='.repeat(62)}`);
console.log(`  PASSED: ${passed}    FAILED: ${failed}`);
if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }
console.log('='.repeat(62));

await new Promise((r) => server.close(r));
realExit(failed ? 1 : 0);
