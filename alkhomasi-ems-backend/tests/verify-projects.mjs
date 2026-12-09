/**
 * Projects, clients, assignments, timesheets, the Project Manager role and
 * derived allocation — each rule asserted by running it against the real app
 * on the in-memory store.
 *
 *   NODE_ENV=test node tests/verify-projects.mjs
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import '../src/models/index.js';
import { installMemoryDatabase } from './helpers/memory-db.mjs';
import { FRONTEND_SRC } from './helpers/frontend-path.mjs';

installMemoryDatabase();

const { createApp } = await import('../src/app.js');
const { setupAndLoadDemo: runSeed, PEOPLE } = await import('../src/seed/seed.js');
const {
  Employee, Department, AttendanceRecord, AuditLog, Project, ProjectAssignment, Timesheet, Client,
} = await import('../src/models/index.js');
const { PERMISSIONS, DEFAULT_ROLE_PERMISSIONS, ROLES, PERMISSION_CATALOG } = await import('../src/config/permissions.js');
const billing = await import('../src/config/billing.reference.js');
const allocation = await import('../src/modules/projects/allocation.js');
const { weekStartOf } = await import('../src/modules/timesheets/timesheet.service.js');
const dates = await import('../src/utils/dates.js');
const { SEED_CLIENTS, SEED_PROJECTS } = await import('../src/seed/projects.seed.js');

let passed = 0;
let failed = 0;
const failures = [];
function record(name, ok, detail = '') {
  if (ok) { passed += 1; console.log(`  PASS  ${name}`); }
  else { failed += 1; failures.push(`${name} — ${detail}`); console.log(`  FAIL  ${name}\n        ${detail}`); }
}
const section = (t) => console.log(`\n=== ${t} ===`);
const show = (v) => JSON.stringify(v)?.slice(0, 500);

class SeedDone extends Error {}
const realExit = process.exit.bind(process);
process.exit = () => { throw new SeedDone(); };
try { await runSeed(); } catch (e) { if (!(e instanceof SeedDone)) throw e; }
process.exit = realExit;

const app = createApp();
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const BASE = `http://127.0.0.1:${server.address().port}/api/v1`;

async function call(method, urlPath, token, body) {
  const res = await fetch(`${BASE}${urlPath}`, {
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
const login = async (email) => (await call('POST', '/auth/login', null, { email, password: 'Password@123' })).body?.data?.accessToken;

const SUPER = await login('eleanor.vance@company.com');
const HR = await login('marcus.sterling@company.com');
const HREXEC = await login('ethan.wright@company.com');
const MGR = await login('sophia.chen@company.com');
const PAY = await login('rachel.green@company.com');
const TL = await login('lucas.moreno@company.com');
const EMP = await login('david.kim@company.com');
const GUEST = await login('alex.rivera@guest.com');
const PM = await login('priya.nair@company.com');

const today = dates.todayKey();
const day = (n) => dates.shiftDateKey(today, n);
const thisWeek = weekStartOf(today);
const emp = async (email) => Employee.findOne({ email }).lean();
const david = await emp('david.kim@company.com');
const priya = await emp('priya.nair@company.com');
const eleanor = await emp('eleanor.vance@company.com');
const projectByName = async (name) => Project.findOne({ name }).lean();
const P1 = await projectByName('Narmada ERP Rollout');
const P2 = await projectByName('Sahyadri Fleet Tracking Platform');
const P3 = await projectByName('Brightwater Data Pipeline Support');
const P6 = await projectByName('Sahyadri Warehouse Analytics');
const engineering = await Department.findOne({ name: 'Engineering' }).lean();
const sales = await Department.findOne({ name: 'Sales' }).lean();

/* ================================================================ */
section('Role and permissions');
record('Every role signs in, the Project Manager persona included', [SUPER, HR, HREXEC, MGR, PAY, TL, EMP, GUEST, PM].every(Boolean));
record('Project Manager is a seeded persona with its own role', PEOPLE.some((p) => p.email === 'priya.nair@company.com' && p.role === ROLES.PROJECT_MANAGER));
const holds = (role, key) => (DEFAULT_ROLE_PERMISSIONS[role] ?? []).includes(key);
record('PM: projects.view/manage, timesheets.approve, clients.view — not clients.manage or manage_all',
  holds(ROLES.PROJECT_MANAGER, PERMISSIONS.PROJECTS_MANAGE) && holds(ROLES.PROJECT_MANAGER, PERMISSIONS.TIMESHEETS_APPROVE)
  && holds(ROLES.PROJECT_MANAGER, PERMISSIONS.CLIENTS_VIEW) && holds(ROLES.PROJECT_MANAGER, PERMISSIONS.PROJECTS_VIEW)
  && !holds(ROLES.PROJECT_MANAGER, PERMISSIONS.CLIENTS_MANAGE) && !holds(ROLES.PROJECT_MANAGER, PERMISSIONS.PROJECTS_MANAGE_ALL));
record('HR Admin manages every project and clients; finance manages clients and reads projects',
  holds(ROLES.HR_ADMIN, PERMISSIONS.PROJECTS_MANAGE_ALL) && holds(ROLES.HR_ADMIN, PERMISSIONS.CLIENTS_MANAGE)
  && holds(ROLES.PAYROLL_MANAGER, PERMISSIONS.CLIENTS_MANAGE) && holds(ROLES.PAYROLL_MANAGER, PERMISSIONS.PROJECTS_VIEW)
  && !holds(ROLES.PAYROLL_MANAGER, PERMISSIONS.PROJECTS_MANAGE));
record('Employee submits own timesheets and sees own projects; managers see department projects; Guest nothing',
  holds(ROLES.EMPLOYEE, PERMISSIONS.TIMESHEETS_SUBMIT) && holds(ROLES.EMPLOYEE, PERMISSIONS.PROJECTS_VIEW_OWN)
  && !holds(ROLES.EMPLOYEE, PERMISSIONS.PROJECTS_VIEW)
  && holds(ROLES.DEPARTMENT_MANAGER, PERMISSIONS.PROJECTS_VIEW_DEPT) && holds(ROLES.TEAM_LEAD, PERMISSIONS.PROJECTS_VIEW_DEPT)
  && DEFAULT_ROLE_PERMISSIONS[ROLES.GUEST].every((k) => !/^(projects|clients|timesheets)\./.test(k)));
record('Every new key is in the catalogue under Projects',
  ['clients.view', 'clients.manage', 'projects.view', 'projects.view_own', 'projects.view_dept', 'projects.manage', 'projects.manage_all', 'timesheets.submit', 'timesheets.approve']
    .every((k) => PERMISSION_CATALOG.some((c) => c.key === k && c.category === 'Projects')));
/* ================================================================ */
section('Reference data');
const feRef = fs.readFileSync(path.join(FRONTEND_SRC, 'config/billingReference.ts'), 'utf8');
const feStates = [...feRef.matchAll(/\{ name: '([^']+)', gstCode: '(\d{2})' \}/g)].map((m) => `${m[1]}=${m[2]}`);
record('Frontend states and GST codes match the backend', JSON.stringify(feStates) === JSON.stringify(billing.INDIAN_STATES.map((s) => `${s.name}=${s.gstCode}`)), `${feStates.length} vs ${billing.INDIAN_STATES.length}`);
const feCurrencies = /export const CURRENCIES = \[([^\]]+)\]/.exec(feRef)?.[1].match(/'([A-Z]{3})'/g)?.map((x) => x.slice(1, 4));
record('Frontend currencies match the backend', JSON.stringify(feCurrencies) === JSON.stringify(billing.CURRENCIES), show(feCurrencies));
const feCountries = [...feRef.matchAll(/\{ code: '([A-Z]{2})', name: '([^']+)' \}/g)].map((m) => m[1]);
record('Frontend countries match the backend', JSON.stringify(feCountries) === JSON.stringify(billing.COUNTRY_CODES));
record('GSTIN checksum accepts real numbers and refuses a changed character',
  billing.gstinProblems('27AAPFU0939F1ZV').length === 0 && billing.gstinProblems('29AAGCB7383J1Z4').length === 0
  && billing.gstinProblems('27AAPFU0939F1ZW').length === 1);
record('GSTIN state code must match the billing state', billing.gstinProblems('27AAPFU0939F1ZV', 'Madhya Pradesh').some((p) => /does not match/.test(p)));

/* ================================================================ */
section('Clients');
let r = await call('GET', '/clients', PM);
record('PM reads clients', r.status === 200 && r.body.data.length === SEED_CLIENTS.length, `${r.status} ${r.body?.data?.length}`);
record('Seeded domestic clients are Registered with valid GSTINs; export clients carry no GSTIN',
  r.body.data.filter((c) => c.type === 'Domestic').every((c) => c.gstStatus === 'Registered' && billing.gstinProblems(c.gstin, c.billingAddress.state).length === 0)
  && r.body.data.filter((c) => c.type === 'Export').every((c) => c.gstin === null && c.gstStatus === 'NotApplicable'));
record('Export clients bill in USD and AED', ['USD', 'AED'].every((cur) => r.body.data.some((c) => c.type === 'Export' && c.currency === cur)));
for (const [who, token] of [['Employee', EMP], ['Guest', GUEST], ['Team Lead', TL]]) {
  r = await call('GET', '/clients', token);
  record(`${who} cannot read clients`, r.status === 403, `${r.status}`);
}
const domestic = {
  name: 'Gwalior Smart City Ltd', legalName: 'Gwalior Smart City Development Corporation Limited', type: 'Domestic',
  gstin: null, pan: null, country: 'IN', currency: 'INR', contactName: 'Sanjay Tomar', contactEmail: 'sanjay.tomar@gwaliorsmartcity.in',
  contactPhone: '9425012345', paymentTermsDays: 30, remindersEnabled: true,
  billingAddress: { line1: 'Moti Mahal', line2: '', city: 'Gwalior', state: 'Madhya Pradesh', postalCode: '474007' },
};
r = await call('POST', '/clients', PM, domestic);
record('PM cannot create a client', r.status === 403, `${r.status}`);
r = await call('POST', '/clients', PAY, { ...domestic, paymentTermsDays: undefined });
record('Payment terms are required (no default)', r.status === 422 && /Payment terms/.test(JSON.stringify(r.body)), `${r.status}`);
r = await call('POST', '/clients', PAY, { ...domestic, remindersEnabled: undefined });
record('The payment-reminder choice is required on a new client (no default)', r.status === 422 && /payment reminders/.test(JSON.stringify(r.body)), `${r.status}`);
r = await call('POST', '/clients', PAY, { ...domestic, gstin: '23AACCG1234K1ZA' });
record('A GSTIN with a wrong check character is refused', r.status === 422 && /check character/.test(r.body?.message), `${r.status} ${r.body?.message}`);
const goodMp = `23AACCG1234K1Z${billing.gstinCheckDigit('23AACCG1234K1Z')}`;
const goodMh = `27AACCG1234K1Z${billing.gstinCheckDigit('27AACCG1234K1Z')}`;
r = await call('POST', '/clients', PAY, { ...domestic, gstin: goodMh });
record('A GSTIN from another state is refused', r.status === 422 && /does not match the billing state/.test(r.body?.message), r.body?.message);
r = await call('POST', '/clients', PAY, { ...domestic, currency: 'USD' });
record('A domestic client billed in USD is refused', r.status === 422 && /INR/.test(r.body?.message));
r = await call('POST', '/clients', PAY, { ...domestic, billingAddress: { ...domestic.billingAddress, postalCode: '47400' } });
record('A five-digit PIN code is refused', r.status === 422 && /PIN code/.test(r.body?.message));
r = await call('POST', '/clients', PAY, { ...domestic, type: 'Export', country: 'GB', currency: 'GBP', gstin: goodMp, billingAddress: { ...domestic.billingAddress, postalCode: 'SW1A 1AA' } });
record('An export client with a GSTIN is refused', r.status === 422 && /no GSTIN/.test(r.body?.message));
r = await call('POST', '/clients', PAY, { ...domestic, pan: 'AACCX9999K', gstin: goodMp });
record('A PAN that differs from the one inside the GSTIN is refused', r.status === 422 && /does not match the PAN/.test(r.body?.message));
r = await call('POST', '/clients', PAY, domestic);
const unregistered = r.body?.data;
record('An unregistered domestic client is accepted and flagged Unregistered', r.status === 201 && unregistered?.gstStatus === 'Unregistered' && unregistered.gstin === null && unregistered.billingAddress.stateCode === '23', show(r.body));
r = await call('POST', '/clients', HR, { ...domestic, name: 'gwalior smart city ltd' });
record('Client names are unique regardless of case', r.status === 409, `${r.status}`);
r = await call('PUT', `/clients/${unregistered.id}`, PAY, { ...domestic, gstin: goodMp, pan: 'AACCG1234K' });
record('Adding a GSTIN registers the client', r.status === 200 && r.body.data.gstStatus === 'Registered', show(r.body));
const narmada = await Client.findOne({ name: 'Narmada Infotech Solutions' }).lean();
r = await call('PATCH', `/clients/${narmada._id}/status`, PAY, { status: 'Inactive' });
record('A client with open projects cannot be made inactive', r.status === 409 && /PRJ-/.test(r.body?.message), `${r.status} ${r.body?.message}`);
r = await call('PUT', `/clients/${narmada._id}`, PAY, { ...SEED_CLIENTS[0], gstin: narmada.gstin, currency: 'INR', type: 'Export', country: 'US' });
record('A client with projects cannot change type', r.status === 409 || r.status === 422, `${r.status}`);

/* ================================================================ */
section('Project scope');
r = await call('GET', '/projects?limit=200', EMP);
const empCodes = (r.body?.data ?? []).map((p) => p.code).sort();
record('An employee sees only the projects they are assigned to', r.status === 200 && JSON.stringify(empCodes) === JSON.stringify([P1.code, P2.code].sort()), show(empCodes));
record('…without contract values, rates or the change trail', (r.body?.data ?? []).every((p) => p.contractValue === undefined && p.defaultRates === undefined && p.showsFinancials === false));
r = await call('GET', `/projects/${P3._id}`, EMP);
record('…and is refused a project they are not on', r.status === 403, `${r.status}`);
r = await call('GET', '/projects', GUEST);
record('Guest cannot read projects', r.status === 403, `${r.status}`);
r = await call('GET', '/projects?limit=200', PAY);
record('Finance reads every project with its money', r.status === 200 && r.body.data.length === SEED_PROJECTS.length
  && r.body.data.find((p) => p.code === P2.code)?.contractValue === 1800000, `${r.body?.data?.length}`);
r = await call('GET', '/projects?limit=200', PM);
record('The PM sees every project; only their own are manageable',
  r.status === 200 && r.body.data.find((p) => p.code === P1.code)?.canManage === true && r.body.data.find((p) => p.code === P3.code)?.canManage === false);

/* ================================================================ */
section('Projects: create, validate, transitions');
const projectBody = (over = {}) => ({
  name: 'Gwalior Smart Parking', clientId: unregistered.id, description: 'Parking guidance system.', billingModel: 'FixedPrice',
  startDate: day(-10), endDate: day(200), projectManagerId: String(priya._id), departmentId: String(engineering._id),
  sacCode: '998314', contractValue: 100000, retainer: null, defaultRates: [], plannedHours: 400, notes: '', ...over,
});
r = await call('POST', '/projects', PM, projectBody({ contractValue: null }));
record('A fixed-price project needs its contract value', r.status === 422 && /contract value/.test(r.body?.message), r.body?.message);
r = await call('POST', '/projects', PM, projectBody({ currency: 'USD' }));
record('A domestic client\'s project is billed in INR', r.status === 422 && /INR/.test(r.body?.message));
r = await call('POST', '/projects', PM, projectBody({ sacCode: '123456' }));
record('An SAC that is not a 99xxxx services code is refused', r.status === 422, `${r.status}`);
r = await call('POST', '/projects', PM, projectBody({ projectManagerId: String(eleanor._id) }));
record('A PM cannot create a project for someone else to manage', r.status === 422 && /manage yourself/.test(r.body?.message));
r = await call('POST', '/projects', HR, projectBody({ projectManagerId: String(david._id) }));
record('Only someone whose role can manage projects can be named PM', r.status === 422 && /cannot manage projects/.test(r.body?.message), r.body?.message);
r = await call('POST', '/projects', EMP, projectBody({ projectManagerId: String(david._id) }));
record('An employee cannot create a project', r.status === 403);
r = await call('POST', '/projects', PM, projectBody({ endDate: day(-20) }));
record('End before start is refused', r.status === 422);
r = await call('POST', '/projects', PM, projectBody());
const PX = r.body?.data;
record('PM creates a project as a Draft with the next PRJ code', r.status === 201 && PX?.status === 'Draft' && /^PRJ-\d{4}$/.test(PX.code) && PX.code === 'PRJ-0007', show(r.body));
r = await call('GET', '/projects/manager-options', HR);
record('Eligible managers are exactly people whose role can manage projects', r.status === 200
  && r.body.data.some((m) => m.id === String(priya._id)) && !r.body.data.some((m) => m.id === String(david._id)), show(r.body?.data?.map((m) => m.name)));
r = await call('POST', `/projects/${PX.id}/status`, PM, { status: 'Completed' });
record('Draft cannot jump to Completed', r.status === 422 && /Valid next statuses: Active, Cancelled/.test(r.body?.message), r.body?.message);
r = await call('POST', `/projects/${PX.id}/status`, PM, { status: 'Active' });
record('Draft → Active', r.status === 200 && r.body.data.status === 'Active', show(r.body?.message));
r = await call('POST', `/projects/${PX.id}/status`, PM, { status: 'OnHold' });
record('On hold needs a reason', r.status === 422);
r = await call('POST', `/projects/${PX.id}/status`, PM, { status: 'OnHold', reason: 'Client funding review' });
record('Active → OnHold with a reason', r.status === 200 && r.body.data.status === 'OnHold');
r = await call('POST', `/projects/${PX.id}/status`, PM, { status: 'Active' });
record('OnHold → Active', r.status === 200);
r = await call('POST', `/projects/${P3._id}/status`, PM, { status: 'OnHold', reason: 'test' });
record('A PM cannot change a project they do not manage', r.status === 403, `${r.status}`);
r = await call('PUT', `/projects/${P3._id}`, PM, { ...projectBody(), clientId: String(P3.client), billingModel: 'Retainer', contractValue: null, retainer: { monthlyAmount: 8500, billingDay: 1 } });
record('…nor edit it', r.status === 403);
const P5 = await projectByName('Narmada HR Portal Phase 1');
r = await call('POST', `/projects/${P5._id}/status`, SUPER, { status: 'Active' });
record('Completed is final', r.status === 422 && /final status/.test(r.body?.message));
r = await call('POST', `/projects/${P1._id}/status`, PM, { status: 'Completed' });
record('A project with hours awaiting approval cannot be completed', r.status === 409 && /awaiting approval/.test(r.body?.message), r.body?.message);

/* ================================================================ */
section('Milestones');
const ms = (over) => ({ name: 'Design', description: '', dueDate: day(20), amount: null, percentage: null, ...over });
r = await call('POST', `/projects/${PX.id}/milestones`, PM, ms({ percentage: 60 }));
record('A 60% milestone is added', r.status === 201 && r.body.data.milestones[0].resolvedAmount === 60000, show(r.body?.data?.milestones));
r = await call('POST', `/projects/${PX.id}/milestones`, PM, ms({ name: 'Build', percentage: 50 }));
record('Percentages over 100% are refused', r.status === 422 && /over 100%/.test(r.body?.message));
r = await call('POST', `/projects/${PX.id}/milestones`, PM, ms({ name: 'Build', amount: 50000 }));
record('Amounts over the contract value are refused', r.status === 422 && /over the contract value/.test(r.body?.message), r.body?.message);
r = await call('POST', `/projects/${PX.id}/milestones`, PM, ms({ name: 'Both', amount: 100, percentage: 10 }));
record('Amount and percentage together are refused', r.status === 422);
r = await call('POST', `/projects/${PX.id}/milestones`, PM, ms({ name: 'Build', amount: 40000 }));
const build = r.body?.data?.milestones?.find((m) => m.name === 'Build');
record('A 40,000 milestone fills the contract exactly', r.status === 201 && build?.resolvedAmount === 40000);
r = await call('POST', `/projects/${PX.id}/milestones/${build.id}/status`, PM, { status: 'Completed' });
record('Completing a milestone needs the completion date', r.status === 422 && /date/.test(r.body?.message));
r = await call('POST', `/projects/${PX.id}/milestones/${build.id}/status`, PM, { status: 'Completed', completedOn: day(1) });
record('…which cannot be in the future', r.status === 422);
r = await call('POST', `/projects/${PX.id}/milestones/${build.id}/status`, PM, { status: 'Completed', completedOn: today });
record('PM completes the milestone with a date', r.status === 200 && r.body.data.milestones.find((m) => m.id === build.id)?.completedBy === 'Priya Nair');
r = await call('POST', `/projects/${PX.id}/milestones/${build.id}/status`, PM, { status: 'Invoiced' });
record('Invoiced cannot be set by hand', r.status === 422 && /invoicing/.test(r.body?.message));
r = await call('DELETE', `/projects/${PX.id}/milestones/${build.id}`, PM);
record('A completed milestone cannot be removed', r.status === 409);
r = await call('PUT', `/projects/${PX.id}`, PM, projectBody({ plannedHours: 450, notes: 'Scope confirmed in kickoff.' }));
record('PM edits their project', r.status === 200 && r.body.data.plannedHours === 450 && r.body.data.code === PX.code, `${r.status} ${r.body?.message}`);
r = await call('PUT', `/projects/${PX.id}`, PM, projectBody({ contractValue: 90000 }));
record('The contract value cannot drop below the milestones', r.status === 422 && /cannot be lower/.test(r.body?.message));
r = await call('POST', `/projects/${P1._id}/milestones`, PM, ms({ amount: 1000 }));
record('Milestones are refused on a T&M project', r.status === 422 && /fixed-price/.test(r.body?.message));

/* ================================================================ */
section('Assignments and derived allocation');
let seq = 0;
async function staffer(fields = {}) {
  seq += 1;
  const e = await Employee.create({
    employeeCode: `PRJT-${100 + seq}`, firstName: 'Proj', lastName: `Tester${seq}`, email: `proj.tester${seq}@company.com`,
    department: engineering._id, designation: 'Software Engineer', joinDate: '2022-01-10', status: 'Active', ...fields,
  });
  await allocation.recomputeAllocation({ employeeIds: [e._id] });
  return e;
}
const allocOf = async (id) => (await Employee.findById(id).lean()).allocationStatus;
const assign = (projectId, body, token = PM) => call('POST', `/projects/${projectId}/assignments`, token, {
  role: 'Developer', allocationPercent: 50, startDate: day(-5), endDate: null, billable: true, billingRate: null, ...body,
});

const A = await staffer();
record('A new employee with no assignment is Bench', await allocOf(A._id) === 'Bench');
r = await assign(P1._id, { employeeId: String(A._id), allocationPercent: 70 });
record('Assigning to an Active project makes them Allocated', r.status === 201 && await allocOf(A._id) === 'Allocated', `${r.status} ${r.body?.message}`);
const row = r.body.data.find((x) => x.employeeId === String(A._id));
record('…and the rate falls back to the project rate for the designation', row?.effectiveRate === 1800 && row.rateSource === 'designation', show(row));
r = await assign(P2._id, { employeeId: String(A._id), allocationPercent: 40 });
record('Over 100% across overlapping assignments is refused, naming the conflicts',
  r.status === 422 && /110%/.test(r.body?.message) && r.body.errors?.some((e) => e.conflict?.projectCode === P1.code), show(r.body));
r = await assign(P2._id, { employeeId: String(A._id), allocationPercent: 30 });
record('Exactly 100% is accepted', r.status === 201, `${r.status} ${r.body?.message}`);
r = await assign(P2._id, { employeeId: String(A._id), allocationPercent: 10, startDate: day(1) });
record('A second overlapping assignment on the same project is refused', r.status === 422);
const later = await staffer();
await assign(P2._id, { employeeId: String(later._id), allocationPercent: 80, startDate: day(30), endDate: day(50) });
r = await assign(P1._id, { employeeId: String(later._id), allocationPercent: 80, startDate: day(-5), endDate: day(20) });
record('Allocation only counts overlapping dates', r.status === 201, `${r.status} ${r.body?.message}`);
r = await assign(P1._id, { employeeId: String(A._id), startDate: day(-100) });
record('An assignment cannot start before the project', r.status === 422 && /before the project starts/.test(r.body?.message));
r = await assign(PX.id, { employeeId: String(later._id), allocationPercent: 10, startDate: day(-5), endDate: day(400) });
record('…nor run past its end date', r.status === 422 && /past the project/.test(r.body?.message), r.body?.message);
const gone = await staffer({ status: 'Separated', separationReason: 'Resigned', resignationDate: '2026-01-01', exitDate: '2026-02-01' });
r = await assign(P1._id, { employeeId: String(gone._id) });
record('A separated employee cannot be assigned', r.status === 422 && /left the organisation/.test(r.body?.message));
const leaving = await staffer({ status: 'Notice Period', resignationDate: day(-10), exitDate: day(20) });
r = await assign(P1._id, { employeeId: String(leaving._id), allocationPercent: 50 });
record('Notice Period: an open-ended assignment is refused', r.status === 422 && /last working day/.test(r.body?.message));
r = await assign(P1._id, { employeeId: String(leaving._id), allocationPercent: 50, endDate: day(25) });
record('…as is one past the exit date', r.status === 422);
r = await assign(P1._id, { employeeId: String(leaving._id), allocationPercent: 50, endDate: day(20) });
record('…and one ending on the exit date is accepted', r.status === 201);
const analyst = await staffer({ designation: 'Business Analyst' });
r = await assign(P1._id, { employeeId: String(analyst._id) });
record('Billable T&M with no rate and no designation default is refused', r.status === 422 && /billing rate/.test(r.body?.message));
r = await assign(P1._id, { employeeId: String(analyst._id), billable: false, billingRate: 900 });
record('A non-billable assignment carries no rate', r.status === 422);
r = await assign(P2._id, { employeeId: String(analyst._id), billingRate: 900 });
record('Rates apply to T&M only', r.status === 422 && /time-and-materials/.test(r.body?.message));
r = await assign(P1._id, { employeeId: String(analyst._id), billingRate: 1650 });
record('A billable T&M assignment with its own rate is accepted', r.status === 201 && r.body.data.find((x) => x.employeeId === String(analyst._id))?.rateSource === 'assignment');
r = await assign(P3._id, { employeeId: String(analyst._id), billingRate: null, allocationPercent: 10 }, PM);
record('A PM cannot staff a project they do not manage', r.status === 403);
r = await assign(P1._id, { employeeId: String(analyst._id), allocationPercent: 10 }, EMP);
record('An employee cannot assign anyone', r.status === 403);

const B = await staffer();
r = await assign(P1._id, { employeeId: String(B._id), allocationPercent: 50, startDate: day(-5) });
const bAssignment = r.body?.data?.find((x) => x.employeeId === String(B._id));
record('B is Allocated', await allocOf(B._id) === 'Allocated');
r = await call('PUT', `/projects/${P1._id}/assignments/${bAssignment.id}`, PM, { role: 'Developer', allocationPercent: 50, startDate: day(-5), endDate: day(-1), billable: true, billingRate: null });
record('Ending the assignment (end date yesterday) returns B to Bench', r.status === 200 && await allocOf(B._id) === 'Bench', `${r.status} ${await allocOf(B._id)}`);
record('Derivation for a future day after every assignment ends gives Bench',
  allocation.deriveAllocation({ status: 'Active' }, [{ project: P1._id, startDate: day(-5), endDate: day(10) }], new Map([[String(P1._id), { status: 'Active', endDate: null }]]), day(11)) === 'Bench'
  && allocation.deriveAllocation({ status: 'Separated' }, [], new Map(), today) === null);
const C = await staffer();
await assign(P6._id, { employeeId: String(C._id), allocationPercent: 50, billingRate: 1500 }, HR);
record('An assignment on an OnHold project is Bench', await allocOf(C._id) === 'Bench');
r = await call('POST', `/projects/${P6._id}/status`, PM, { status: 'Active' });
record('Reactivating the project makes its team Allocated', r.status === 200 && await allocOf(C._id) === 'Allocated', `${r.status} ${r.body?.message}`);
await call('POST', `/projects/${P6._id}/status`, PM, { status: 'OnHold', reason: 'Back on hold for the test' });
record('…and putting it back on hold returns them to Bench', await allocOf(C._id) === 'Bench');
r = await call('PUT', `/employees/${A._id}`, HR, { allocationStatus: 'Bench' });
record('Writing allocation directly is refused with the reason', r.status === 422 && /derived from project assignments/.test(JSON.stringify(r.body)), `${r.status}`);
r = await call('GET', `/employees/${A._id}`, HR);
record('The employee record shows the derived value', r.body?.data?.allocationStatus === 'Allocated');
const seededAlloc = new Map((await Employee.find({ status: { $ne: 'Separated' } }).lean()).map((e) => [e.email, e.allocationStatus]));
record('Seed derivation yields both Allocated and Bench',
  seededAlloc.get('david.kim@company.com') === 'Allocated' && seededAlloc.get('owen.fletcher@company.com') === 'Allocated'
  && seededAlloc.get('sofia.rossi@company.com') === 'Bench' && seededAlloc.get('ishaan.verma@company.com') === 'Bench'
  && seededAlloc.get('yuki.nakamura@company.com') === 'Bench');
record('Separated employees carry no allocation', (await Employee.find({ status: 'Separated', email: { $regex: 'nathan' } }).lean()).every((e) => e.allocationStatus === null));

r = await call('GET', `/projects/by-employee/${david._id}`, EMP);
record('An employee lists their own current projects', r.status === 200 && r.body.data.map((x) => x.projectCode).sort().join() === [P1.code, P2.code].sort().join());
r = await call('GET', `/projects/by-employee/${priya._id}`, EMP);
record('…but not a colleague\'s', r.status === 403);

// Shortening a project's end date: open-ended assignments follow it; explicit later ends do not.
const endProbe = (await call('POST', '/projects', PM, projectBody({ name: 'End-date probe', endDate: day(200) }))).body?.data;
const openStaffer = await staffer();
r = await assign(endProbe.id, { employeeId: String(openStaffer._id), allocationPercent: 10, billable: false });
record('Probe: an open-ended assignment on a draft project', r.status === 201, `${r.status} ${r.body?.message}`);
r = await call('PUT', `/projects/${endProbe.id}`, PM, projectBody({ name: 'End-date probe', endDate: day(100) }));
record('The end date can be brought in over an open-ended assignment (it follows the project)', r.status === 200 && r.body.data.endDate === day(100), `${r.status} ${r.body?.message}`);
const fixedStaffer = await staffer();
r = await assign(endProbe.id, { employeeId: String(fixedStaffer._id), allocationPercent: 10, billable: false, endDate: day(90) });
r = await call('PUT', `/projects/${endProbe.id}`, PM, projectBody({ name: 'End-date probe', endDate: day(80) }));
record('…but not before an assignment\'s own end date', r.status === 422 && /fall outside the new dates/.test(r.body?.message) && r.body.message.includes(fixedStaffer.lastName), r.body?.message);

r = await assign(endProbe.id, { employeeId: String(fixedStaffer._id), allocationPercent: 5, billable: false, startDate: day(1) });
record('Assignment messages give dates as DD/MM/YYYY, not ISO keys', r.status === 422 && r.body?.message?.includes(day(-5).split('-').reverse().join('/')) && !r.body.message.includes(day(-5)), r.body?.message);
const lateProbe = (await call('POST', '/projects', PM, projectBody({ name: 'Late-hours probe', endDate: day(200) }))).body?.data;
const lateStaffer = await staffer();
await assign(lateProbe.id, { employeeId: String(lateStaffer._id), allocationPercent: 10, billable: false, startDate: day(-10) });
const lateWeek = weekStartOf(day(-2));
await Timesheet.create({ employee: lateStaffer._id, weekStart: lateWeek, weekEnd: dates.shiftDateKey(lateWeek, 6), totalHours: 3,
  lines: [{ id: crypto.randomUUID(), project: lateProbe.id, status: 'Draft', entries: [{ date: day(-2), hours: 3, note: '' }], totalHours: 3 }] });
r = await call('PUT', `/projects/${lateProbe.id}`, PM, projectBody({ name: 'Late-hours probe', endDate: day(-3) }));
record('…nor before hours already logged on the project', r.status === 422 && r.body?.message.includes(`logged after the new end date (${day(-2).split("-").reverse().join("/")})`), r.body?.message);

/* ================================================================ */
section('Timesheets');
const W5 = dates.shiftDateKey(thisWeek, -35);
const monday = W5;
const tue = dates.shiftDateKey(W5, 1);
const wed = dates.shiftDateKey(W5, 2);
r = await call('GET', `/timesheets/mine?weekStart=${dates.shiftDateKey(thisWeek, 1)}`, EMP);
record('A week must start on a Monday', r.status === 422);
r = await call('GET', `/timesheets/mine?weekStart=${W5}`, EMP);
record('The week lists the projects David is assigned to', r.status === 200 && r.body.data.projects.map((p) => p.code).sort().join() === [P1.code, P2.code].sort().join()
  && r.body.data.timesheet === null, show(r.body?.data?.projects?.map((p) => p.code)));
const save = (lines, token = EMP, week = W5) => call('PUT', `/timesheets/mine/${week}`, token, { lines });
r = await save([{ projectId: String(P3._id), entries: [{ date: monday, hours: 2 }] }]);
record('Hours on a project the employee is not assigned to are refused', r.status === 422 && /not assigned/.test(r.body?.message));
r = await save([{ projectId: String(P1._id), entries: [{ date: monday, hours: 14 }] }, { projectId: String(P2._id), entries: [{ date: monday, hours: 11 }] }]);
record('More than 24 hours in a day is refused', r.status === 422 && /at most 24/.test(r.body?.message));
r = await save([{ projectId: String(P1._id), entries: [{ date: monday, hours: 2.3 }] }]);
record('Hours are quarter-hour steps', r.status === 422 && /quarter/.test(JSON.stringify(r.body)));
r = await save([{ projectId: String(P1._id), entries: [{ date: day(1), hours: 2 }] }], EMP, thisWeek);
record('Future days are refused', r.status === 422);
await AttendanceRecord.create({ employee: david._id, date: tue, status: 'Absent', workHours: 0 });
r = await save([
  { projectId: String(P1._id), entries: [{ date: monday, hours: 4.75 }, { date: tue, hours: 4 }] },
  { projectId: String(P2._id), entries: [{ date: monday, hours: 3.25 }, { date: wed, hours: 3 }] },
]);
record('A valid draft is saved, even with hours on an absent day (warned, not blocked)',
  r.status === 200 && r.body.data.timesheet.totalHours === 15 && r.body.data.warnings.some((w) => w.date === tue && w.kind === 'absent'), `${r.status} ${r.body?.message}`);
r = await call('POST', `/timesheets/mine/${W5}/submit`, EMP, {});
record('Submitting moves every draft line to Submitted', r.status === 200 && r.body.data.timesheet.lines.every((l) => l.status === 'Submitted'), show(r.body?.message));
r = await save([{ projectId: String(P1._id), entries: [{ date: monday, hours: 1 }] }, { projectId: String(P2._id), entries: [{ date: monday, hours: 3.25 }, { date: wed, hours: 3 }] }]);
record('Submitted hours cannot be edited', r.status === 422 && /awaiting approval/.test(r.body?.message), r.body?.message);
r = await call('GET', `/timesheets/approvals?weekStart=${W5}`, PM);
const p1Line = r.body?.data?.find((x) => x.projectCode === P1.code && x.employeeId === String(david._id));
record('The PM sees the line, with the absent day flagged', r.status === 200 && p1Line?.warnings.some((w) => w.date === tue), show(r.body?.data));
const decide = (line, action, body, token = PM) => call('POST', `/timesheets/${line.timesheetId}/lines/${line.lineId}/${action}`, token, body);
r = await decide(p1Line, 'approve', {}, EMP);
record('An employee cannot approve', r.status === 403);
r = await decide(p1Line, 'reject', { comment: '' });
record('Rejecting needs a comment', r.status === 422);
r = await decide(p1Line, 'reject', { comment: 'Tuesday shows you as absent; correct it.' });
record('PM rejects with a comment', r.status === 200 && r.body.data.status === 'Rejected');
r = await save([
  { projectId: String(P1._id), entries: [{ date: monday, hours: 4.75 }] },
  { projectId: String(P2._id), entries: [{ date: monday, hours: 3.25 }, { date: wed, hours: 3 }] },
]);
record('The employee corrects a rejected line (back to Draft) while the other stays submitted',
  r.status === 200 && r.body.data.timesheet.lines.find((l) => l.projectId === String(P1._id))?.status === 'Draft'
  && r.body.data.timesheet.lines.find((l) => l.projectId === String(P2._id))?.status === 'Submitted', `${r.status} ${r.body?.message}`);
await call('POST', `/timesheets/mine/${W5}/submit`, EMP, {});
r = await call('GET', `/timesheets/approvals?weekStart=${W5}&projectId=${P1._id}`, PM);
const resubmitted = r.body.data.find((x) => x.employeeId === String(david._id));
r = await decide(resubmitted, 'approve', { comment: 'Thanks' });
record('PM approves the resubmitted line', r.status === 200 && r.body.data.status === 'Approved');
r = await save([
  { projectId: String(P1._id), entries: [{ date: monday, hours: 5 }] },
  { projectId: String(P2._id), entries: [{ date: monday, hours: 3.25 }, { date: wed, hours: 3 }] },
]);
record('Approved hours cannot be edited', r.status === 422 && /approved and cannot be edited/.test(r.body?.message));
r = await decide(resubmitted, 'reopen', { reason: '' });
record('Reopening needs a reason', r.status === 422);
const sheetRow = await Timesheet.findById(resubmitted.timesheetId);
sheetRow.lines.find((l) => l.id === resubmitted.lineId).invoicedHours = 4.75;
sheetRow.lines.find((l) => l.id === resubmitted.lineId).invoiceRef = 'INV-TEST-1';
await sheetRow.save();
r = await decide(resubmitted, 'reopen', { reason: 'Client asked for a split' });
record('Invoiced hours cannot be reopened', r.status === 409 && /invoiced/.test(r.body?.message));
sheetRow.lines.find((l) => l.id === resubmitted.lineId).invoicedHours = 0;
sheetRow.lines.find((l) => l.id === resubmitted.lineId).invoiceRef = null;
await sheetRow.save();
r = await decide(resubmitted, 'reopen', { reason: 'Client asked for a split' });
record('PM reopens approved hours with a reason', r.status === 200 && r.body.data.status === 'Draft');

// Own and other-project approvals.
const priyaSheet = (await Timesheet.find({ employee: priya._id }).lean()).find((s) => s.lines.some((l) => l.status === 'Submitted'));
const priyaLine = priyaSheet?.lines.find((l) => l.status === 'Submitted');
r = priyaLine ? await decide({ timesheetId: String(priyaSheet._id), lineId: priyaLine.id }, 'approve', {}) : { status: 0 };
record('A PM cannot approve their own hours', r.status === 403 && /own hours/.test(r.body?.message), `${r.status} ${r.body?.message}`);
r = await call('GET', '/timesheets/approvals', PM);
record('…and is not offered them', r.status === 200 && !r.body.data.some((x) => x.employeeId === String(priya._id)) && r.body.data.every((x) => [String(P1._id), String(P2._id), String(PX.id), String(P6._id)].includes(x.projectId)));
const peter = await emp('peter.ashworth@company.com');
const peterSheet = (await Timesheet.find({ employee: peter._id }).lean()).find((s) => s.lines.some((l) => l.status === 'Submitted'));
const peterLine = peterSheet?.lines.find((l) => l.status === 'Submitted');
r = await decide({ timesheetId: String(peterSheet._id), lineId: peterLine.id }, 'approve', {});
record('A PM cannot decide hours on a project they do not manage', r.status === 403, `${r.status}`);
r = await decide({ timesheetId: String(priyaSheet._id), lineId: priyaLine.id }, 'approve', {}, SUPER);
record('The Super Admin approves the PM\'s own hours', r.status === 200);
r = await call('GET', '/timesheets/approvals', TL);
record('Team Lead cannot open approvals', r.status === 403);

let dup = false;
try { await Timesheet.create({ employee: david._id, weekStart: W5, weekEnd: dates.shiftDateKey(W5, 6), lines: [], totalHours: 0 }); } catch (e) { dup = e.code === 11000; }
record('One timesheet per employee per week (unique index)', dup);

{
  // A leave span across a weekend: only its working days are leave days.
  const { LeaveRequest, LEAVE_FINAL_APPROVED } = await import('../src/models/leave.model.js');
  const { absenceDays } = await import('../src/modules/timesheets/timesheet.service.js');
  const W7 = dates.shiftDateKey(thisWeek, -49);
  const thu = dates.shiftDateKey(W7, 3);
  const fri = dates.shiftDateKey(W7, 4);
  const sat = dates.shiftDateKey(W7, 5);
  const sun = dates.shiftDateKey(W7, 6);
  await LeaveRequest.create({
    employee: david._id, leaveType: 'Annual Leave', startDate: thu, endDate: dates.shiftDateKey(W7, 7),
    totalDays: 3, reason: 'Probe', status: LEAVE_FINAL_APPROVED, appliedDate: W7,
  });
  await AttendanceRecord.create({ employee: david._id, date: sat, status: 'Absent', workHours: 0 });
  const warned = (await absenceDays(String(david._id), W7, sun)).map((w) => w.date);
  record('Leave warnings cover only the working days of the span (Thu, Fri), not the weekend',
    warned.join() === [thu, fri].join(), warned.join());
}

r = await call('DELETE', `/projects/${P1._id}/assignments/${(await ProjectAssignment.findOne({ project: P1._id, employee: david._id }).lean())._id}`, PM);
record('An assignment with logged hours cannot be removed', r.status === 409 && /End it instead/.test(r.body?.message));

/* ================================================================ */
section('Hours, activity and summary');
r = await call('GET', `/projects/${P1._id}/hours`, PM);
const sheets = await Timesheet.find({ projects: P1._id }).lean();
let approvedRaw = 0;
let loggedRaw = 0;
for (const s of sheets) for (const l of s.lines) if (String(l.project) === String(P1._id)) {
  if (l.status === 'Approved') approvedRaw += l.totalHours;
  if (l.status !== 'Rejected') loggedRaw += l.totalHours;
}
const r2 = (x) => Math.round(x * 100) / 100;
record('Hours totals equal the raw lines', r.status === 200 && r.body.data.totals.approved === r2(approvedRaw) && r.body.data.totals.logged === r2(loggedRaw), show(r.body?.data?.totals));
record('Burn is approved over planned hours', r.body.data.burnPercent === r2((r2(approvedRaw) / 1200) * 100), `${r.body.data.burnPercent}`);
r = await call('GET', `/projects/${P3._id}/hours`, SUPER);
record('No planned hours means no burn figure (never an invented budget)', r.status === 200 && r.body.data.burnPercent === null);
await ProjectAssignment.updateOne({ project: P1._id, employee: david._id }, { $set: { billingRate: null } });
await Project.updateOne({ _id: P1._id }, { $set: { defaultRates: [] } });
r = await call('GET', `/projects/${P1._id}/hours`, PM);
record('Approved hours without a billing rate are surfaced', r.body.data.issues.some((i) => /David Kim/.test(i) && /no billing rate/.test(i)), show(r.body.data.issues));
await Project.updateOne({ _id: P1._id }, { $set: { defaultRates: P1.defaultRates } });
r = await call('GET', `/projects/${P1._id}/activity`, PM);
record('The PM reads the project activity from the audit trail', r.status === 200 && r.body.data.some((a) => a.action === 'project.assignment_add'));
r = await call('GET', `/projects/${P1._id}/activity`, EMP);
record('…an assigned employee does not', r.status === 403);
r = await call('GET', '/projects/summary', PM);
record('PM summary counts active managed projects and pending approvals', r.status === 200 && r.body.data.managedActive >= 3 && typeof r.body.data.pendingApprovals === 'number', show(r.body?.data));
r = await call('GET', '/timesheets/mine/status', EMP);
record('Employee week status lists this week\'s lines', r.status === 200 && r.body.data.weekStart === thisWeek && r.body.data.assignedProjects === 2, show(r.body?.data));

// Department scope: a Sales project with no Engineering staff is invisible to the Engineering team lead.
r = await call('POST', '/projects', HR, projectBody({ name: 'Sales Portal', projectManagerId: String(priya._id), departmentId: String(sales._id), billingModel: 'TimeAndMaterials', contractValue: null }));
const salesProject = r.body?.data;
r = await call('GET', `/projects/${salesProject?.id}`, TL);
record('Team Lead cannot see another department\'s project', r.status === 403, `${r.status}`);
r = await call('GET', `/projects/${P1._id}`, TL);
record('…but sees their department\'s', r.status === 200 && r.body.data.contractValue === undefined);
r = await call('GET', `/projects/${salesProject?.id}`, MGR);
record('Department Manager is scoped the same way', r.status === 403);

/* ================================================================ */
section('Audit');
const actions = new Set((await AuditLog.find({ module: 'Projects' }).lean()).map((a) => a.action));
const expected = ['client.create', 'client.update', 'project.create', 'project.update', 'project.status', 'project.assignment_add', 'project.assignment_update',
  'project.milestone_add', 'project.milestone_status', 'timesheet.save', 'timesheet.submit', 'timesheet.approve', 'timesheet.reject', 'timesheet.reopen'];
record('Every write is audited', expected.every((a) => actions.has(a)), `missing ${expected.filter((a) => !actions.has(a))}`);
const reopenRow = await AuditLog.findOne({ action: 'timesheet.reopen' }).lean();
record('…with the actor, page and reason', reopenRow?.actorName === 'Priya Nair' && reopenRow.page === '/projects/approvals' && /Client asked for a split/.test(reopenRow.description));
const assignRow = await AuditLog.findOne({ action: 'project.assignment_add', entityId: String(P1._id) }).lean();
record('Assignment rows record the allocation change', /allocation PRJT-/.test(Object.keys(assignRow?.changes ?? {}).join(' ')), show(assignRow?.changes));

console.log(`\n${'='.repeat(62)}`);
console.log(`  PASSED: ${passed}    FAILED: ${failed}`);
if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }
console.log('='.repeat(62));

await new Promise((res) => server.close(res));
realExit(failed ? 1 : 0);
