/**
 * Payroll, F&F and reports defects found in the QA pass, each pinned by the
 * behaviour that was wrong:
 *
 *   - own-payslip scope widened by `?departmentId=` (IDOR)
 *   - ESI and professional tax dropped from stored payslips by the schema
 *   - PT paid-to-date read as 0 from payslips stored before that fix
 *   - a salary-structure save turning the stored PF "no override" (null) into 0%
 *   - a CTC revision recorded with an invented reason
 *   - the structure policy readable by payroll staff, not by employees
 *
 * Statutory blocks are confirmed IN MEMORY for this process only.
 */
import '../src/models/index.js';
import { installMemoryDatabase } from './helpers/memory-db.mjs';

installMemoryDatabase();

const { DEFAULT_SETTINGS } = await import('../src/modules/settings/settings.defaults.js');
DEFAULT_SETTINGS.payrollRules.pfContributionBasis = 'CEILING';
const { STATUTORY_BLOCKS } = await import('../src/config/statutory.india.fy2026-27.js');
const { createApp } = await import('../src/app.js');
const { setupAndLoadDemo: runSeed } = await import('../src/seed/seed.js');
const { Employee, Department, SalaryStructure, SalaryHistory, PayrollRecord, SystemSettings } = await import('../src/models/index.js');
const payrollSvc = await import('../src/modules/payroll/payroll.service.js');
const { invalidateSettingsCache } = await import('../src/modules/settings/settings.service.js');

let passed = 0;
let failed = 0;
const failures = [];
function record(name, ok, detail = '') {
  if (ok) { passed += 1; console.log(`  PASS  ${name}`); }
  else { failed += 1; failures.push(`${name} — ${detail}`); console.log(`  FAIL  ${name}\n        ${detail}`); }
}
const section = (t) => console.log(`\n=== ${t} ===`);
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.011;

class SeedDone extends Error {}
const realExit = process.exit.bind(process);
process.exit = () => { throw new SeedDone(); };
try { await runSeed(); } catch (e) { if (!(e instanceof SeedDone)) throw e; }
process.exit = realExit;
for (const block of Object.values(STATUTORY_BLOCKS)) block.confirmed = true;

const app = createApp();
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const BASE = `http://127.0.0.1:${server.address().port}/api/v1`;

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
async function login(email) {
  const r = await call('POST', '/auth/login', null, { email, password: 'Password@123' });
  return { token: r.body?.data?.accessToken, user: r.body?.data?.user };
}

const PAY = (await login('rachel.green@company.com')).token;
const SUPER = (await login('eleanor.vance@company.com')).token;
const david = await login('david.kim@company.com');
const priya = await login('priya.nair@company.com');

// ------------------------------------------------------------------ seed claims
section('The seed claims no payroll that did not happen');
{
  const { Notification, AuditLog } = await import('../src/models/index.js');
  const { payrollNotification, RETIRED_NOTIFICATION_TITLES } = await import('../src/seed/seed.js');
  // The seed ran with the statutory blocks unsigned, so the engine refused every payslip.
  record('The seed stored no paid payslip (statutory blocks unsigned)', !(await PayrollRecord.exists({ status: 'Paid' })));
  record('…so no payroll notification was seeded', (await Notification.countDocuments({ category: 'payroll' })) === 0,
    JSON.stringify(await Notification.find({ category: 'payroll' }).select('title').lean()));
  record('…and no "processed payroll" audit row', !(await AuditLog.exists({ action: 'payroll.process' })));
  record('No retired seed notice (closed payroll, unscheduled maintenance) is present',
    (await Notification.countDocuments({ title: { $in: RETIRED_NOTIFICATION_TITLES } })) === 0);
  record('payrollNotification() is null while no cycle is paid', (await payrollNotification()) === null);
}

// ------------------------------------------------------------------ generate
section('A generated payslip stores ESI and professional tax');
const CYCLE = '2031-05';
const engineering = await Department.findOne({ name: 'Engineering' }).lean();
const probe = await Employee.create({
  employeeCode: 'EMS-9501', firstName: 'Probe', lastName: 'Esi', email: 'probe.esi@company.com',
  department: engineering._id, designation: 'Analyst', joinDate: '2024-01-01', baseSalary: 240000,
});
// ₹20,000 a month gross: inside the ESI wage limit, and in a PT band.
await SalaryStructure.create({ employee: probe._id, annualCTC: 240000, monthlyBaseSalary: 12000, hra: 4800, specialAllowance: 3200, effectiveDate: '2024-01-01' });
let r = await call('POST', '/payroll/generate', PAY, { cycle: CYCLE, employeeIds: [String(probe._id)] });
record('Generate for the probe → 201', r.status === 201 && r.body?.data?.generatedCount === 1, `${r.status} ${r.body?.message} ${JSON.stringify(r.body?.data?.excluded ?? r.body?.errors)}`);
const stored = await PayrollRecord.findOne({ employee: probe._id, cycleKey: CYCLE }).lean();
const d = stored?.deductions ?? {};
record('Stored deductions carry the ESI employee share', typeof d.employeeStateInsurance === 'number' && d.employeeStateInsurance > 0, JSON.stringify(d));
record('Stored deductions carry professional tax', typeof d.professionalTax === 'number' && d.professionalTax > 0, JSON.stringify(d));
const lines = (d.tax ?? 0) + (d.providentFund ?? 0) + (d.healthInsurance ?? 0) + (d.employeeStateInsurance ?? 0)
  + (d.professionalTax ?? 0) + (d.otherDeductions ?? 0) + (d.uncollectedRelief ?? 0);
record('Stored deduction lines add up to the stored total', near(lines, d.totalDeductions), `lines=${lines} total=${d.totalDeductions}`);
record('…and match the engine breakdown', near(d.employeeStateInsurance, stored?.calculationBreakdown?.statutoryDeductions?.employeeStateInsurance)
  && near(d.professionalTax, stored?.calculationBreakdown?.statutoryDeductions?.professionalTax), JSON.stringify(stored?.calculationBreakdown?.statutoryDeductions));

section('PT paid-to-date counts payslips stored before PT was a deduction field');
const legacyEmp = await Employee.create({
  employeeCode: 'EMS-9502', firstName: 'Probe', lastName: 'Legacy', email: 'probe.legacy@company.com',
  department: engineering._id, designation: 'Analyst', joinDate: '2024-01-01', baseSalary: 240000,
});
// As the strict schema used to leave them: no PT/ESI deduction fields, PT only in the breakdown.
await PayrollRecord.create({
  employee: legacyEmp._id, cycleKey: '2031-04', payrollCycle: 'April 2031', baseSalary: 12000, grossSalary: 20000, netSalary: 19000,
  deductions: { tax: 0, providentFund: 1440, healthInsurance: 0, otherDeductions: 0, totalDeductions: 1690 },
  calculationBreakdown: { statutoryDeductions: { professionalTax: 125, employeeStateInsurance: 150 } }, status: 'Paid', isLocked: true,
});
const batch = await payrollSvc.collectInputsBatch([{ _id: legacyEmp._id }], CYCLE);
record('Batched inputs: PT paid-to-date includes the breakdown figure', batch.get(String(legacyEmp._id))?.professionalTaxPaidToDate === 125,
  `${batch.get(String(legacyEmp._id))?.professionalTaxPaidToDate}`);
const single = await payrollSvc.collectInputs({ _id: legacyEmp._id }, CYCLE);
record('Single-employee inputs agree', single.professionalTaxPaidToDate === 125, `${single.professionalTaxPaidToDate}`);

// ------------------------------------------------------------------ scope
section('Own-payslip scope cannot be widened by a department filter');
const davidEmployee = await Employee.findById(david.user.employeeId).lean();
for (const [who, person] of [['Employee', david], ['Project Manager', priya]]) {
  const emp = await Employee.findById(person.user.employeeId).lean();
  r = await call('GET', `/payroll?limit=200&departmentId=${emp.department}`, person.token);
  const others = (r.body?.data ?? []).filter((p) => p.employeeId !== String(person.user.employeeId));
  record(`${who} + ?departmentId= sees only their own payslips`, r.status === 200 && others.length === 0,
    `${r.status} ${others.length} other payslip(s): ${others.slice(0, 3).map((p) => p.employeeName).join(', ')}`);
}
const otherDept = await Department.findOne({ _id: { $ne: davidEmployee.department } }).lean();
r = await call('GET', `/payroll?limit=200&departmentId=${otherDept._id}`, david.token);
record('Employee + another department → no rows', r.status === 200 && (r.body?.data ?? []).length === 0, `${r.status} ${(r.body?.data ?? []).length}`);
r = await call('GET', `/payroll?limit=200&departmentId=${otherDept._id}&employeeId=${probe._id}`, PAY);
record('Payroll staff: department + employee filters are both applied', r.status === 200 && (r.body?.data ?? []).length === 0, `${(r.body?.data ?? []).length}`);
r = await call('GET', `/payroll?limit=200&departmentId=${engineering._id}&employeeId=${probe._id}`, PAY);
record('…and still find a matching payslip', r.status === 200 && (r.body?.data ?? []).length === 1, `${(r.body?.data ?? []).length}`);

// ------------------------------------------------------------------ structures
section('Salary structure saves');
await SystemSettings.updateOne({ key: 'SYSTEM' }, { $set: { 'payrollRules.basicPercentOfCTC': 50 } });
await invalidateSettingsCache();
r = await call('GET', '/payroll/structure-policy', PAY);
record('Payroll Manager reads the basic-of-CTC policy', r.status === 200 && r.body?.data?.basicPercentOfCTC === 50, `${r.status} ${JSON.stringify(r.body?.data)}`);
r = await call('GET', '/payroll/structure-policy', david.token);
record('Employee cannot read it → 403', r.status === 403, `${r.status}`);

// What the form sent: the stored null PF override, which coercion turned into 0%.
r = await call('POST', '/payroll/salary-structures', PAY, { employeeId: String(probe._id), annualCTC: 240000, providentFundPercent: null, hra: 4800 });
let structure = await SalaryStructure.findOne({ employee: probe._id }).lean();
record('A null PF rate in the body stays "no override" (null), never 0%', r.status === 200 && structure.providentFundPercent === null,
  `${r.status} pf=${structure.providentFundPercent}`);
await SalaryStructure.updateOne({ employee: probe._id }, { $set: { providentFundPercent: 0, providentFundOverrideReason: '' } });
r = await call('POST', '/payroll/salary-structures', PAY, { employeeId: String(probe._id), annualCTC: 240000, hra: 4800 });
structure = await SalaryStructure.findOne({ employee: probe._id }).lean();
record('Saving clears a leftover PF rate that has no reason', r.status === 200 && structure.providentFundPercent === null, `pf=${structure.providentFundPercent}`);
await SalaryStructure.updateOne({ employee: probe._id }, { $set: { providentFundPercent: 10, providentFundOverrideReason: 'Board-approved arrangement' } });
r = await call('POST', '/payroll/salary-structures', PAY, { employeeId: String(probe._id), annualCTC: 240000, hra: 4800 });
structure = await SalaryStructure.findOne({ employee: probe._id }).lean();
record('…but keeps a recorded override with its reason', structure.providentFundPercent === 10, `pf=${structure.providentFundPercent}`);
await SalaryStructure.updateOne({ employee: probe._id }, { $set: { providentFundPercent: null, providentFundOverrideReason: '' } });

const historyBefore = await SalaryHistory.countDocuments({ employee: probe._id });
r = await call('POST', '/payroll/salary-structures', PAY, { employeeId: String(probe._id), annualCTC: 264000 });
record('A CTC change without a reason → 422 naming the reason', r.status === 422 && (r.body?.errors ?? []).some((e) => e.field === 'reason'), `${r.status} ${r.body?.message}`);
record('…and nothing was written', (await SalaryHistory.countDocuments({ employee: probe._id })) === historyBefore
  && (await SalaryStructure.findOne({ employee: probe._id }).lean()).annualCTC === 240000);
r = await call('POST', '/payroll/salary-structures', PAY, { employeeId: String(probe._id), annualCTC: 264000, reason: 'Promotion', effectiveDate: '2031-06-01' });
const revision = await SalaryHistory.findOne({ employee: probe._id }).sort({ createdAt: -1 }).lean();
record('With a reason → saved, and the history records that reason', r.status === 200 && revision?.reason === 'Promotion' && revision?.newCTC === 264000,
  `${r.status} ${JSON.stringify(revision)}`);
r = await call('POST', '/payroll/salary-structures', PAY, { employeeId: String(probe._id), annualCTC: 264000, hra: 5000 });
record('No CTC change needs no reason', r.status === 200, `${r.status} ${r.body?.message}`);

// The generated payslip still computes after the form-style saves (PF not turned into a refusal).
r = await call('POST', `/payroll/${stored._id}/recalculate`, PAY);
record('Recalculating after the saves computes (no PF refusal)', r.status === 200, `${r.status} ${r.body?.message}`);


{
  const { payrollNotification } = await import('../src/seed/seed.js');
  await PayrollRecord.updateOne({ _id: stored._id }, { $set: { status: 'Paid' } });
  const notice = await payrollNotification();
  record('Once a cycle is paid the payroll notice names that cycle', /Payroll paid for/.test(notice?.title ?? '') && notice.title.includes(stored.payrollCycle), JSON.stringify(notice));
  await PayrollRecord.updateOne({ _id: stored._id }, { $set: { status: stored.status } });
}

// ------------------------------------------------------------------ frequency
section('Payroll frequency is Monthly only');
{
  const doc = await SystemSettings.findOne({ key: 'SYSTEM' });
  doc.payrollRules.payFrequency = 'Weekly';
  await doc.save();
  await invalidateSettingsCache();
  r = await call('GET', '/settings', SUPER);
  const rules = r.body?.data?.payrollRules ?? {};
  record('A stored legacy frequency is still readable', r.status === 200 && rules.payFrequency === 'Weekly', `${r.status} ${rules.payFrequency}`);
  const { id: _id, ...body } = rules;
  r = await call('PUT', '/settings/payrollRules', SUPER, { ...body, payFrequency: 'Bi-Weekly' });
  record('Saving Bi-Weekly → 422 saying payroll is monthly only', r.status === 422
    && JSON.stringify(r.body).includes('Payroll runs monthly only'), `${r.status} ${JSON.stringify(r.body?.errors ?? r.body?.message)}`);
  r = await call('PUT', '/settings/payrollRules', SUPER, { ...body, payFrequency: 'Monthly' });
  record('Saving Monthly is accepted', r.status === 200 && r.body?.data?.payrollRules?.payFrequency === 'Monthly', `${r.status} ${r.body?.message} ${JSON.stringify(r.body?.errors)}`);
}

// ------------------------------------------------------------------ reports
section('A saved report template keeps its view');
r = await call('POST', '/reports/saved', PAY, {
  name: 'QA payroll view', reportType: 'payroll',
  filters: { dateRange: 'last-quarter', departmentName: 'Finance', searchQuery: 'analyst' },
});
record('Saving with the view in filters → 201', r.status === 201, `${r.status} ${r.body?.message} ${JSON.stringify(r.body?.errors)}`);
r = await call('GET', '/reports/saved', PAY);
const savedView = (r.body?.data ?? []).find((t) => t.name === 'QA payroll view');
record('…and the period, department and search come back', savedView?.filters?.dateRange === 'last-quarter'
  && savedView?.filters?.departmentName === 'Finance' && savedView?.filters?.searchQuery === 'analyst' && savedView?.createdByName === 'Rachel Green',
  JSON.stringify(savedView));
r = await call('POST', '/reports/saved', PAY, { name: 'QA bad', filters: { dateRange: 'next-century' } });
record('An unknown period id is refused (422)', r.status === 422, `${r.status}`);
r = await call('POST', '/reports/scheduled', SUPER, {
  name: 'QA schedule', frequency: 'Daily', recipients: ['a@company.com'], filters: { dateRange: 'last-month' },
});
record('Schedules still refuse view-only keys (their filters are replayed)', r.status === 422 || r.status === 503, `${r.status}`);

server.close();
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) {
  console.log(failures.map((f) => `  - ${f}`).join('\n'));
  process.exit(1);
}
process.exit(0);
