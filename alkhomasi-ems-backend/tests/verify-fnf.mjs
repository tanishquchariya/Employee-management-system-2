/**
 * Full & Final settlement: computation, finance sign-off gating, workflow,
 * permissions, due date / overdue, audit rows and migration 014 — each
 * asserted by running it against the real app on the in-memory store.
 *
 *   NODE_ENV=test node tests/verify-fnf.mjs
 *
 * Statutory and F&F config blocks are confirmed IN MEMORY here only; the
 * shipped config files keep `confirmed: false`.
 */
import '../src/models/index.js';
import { installMemoryDatabase } from './helpers/memory-db.mjs';

installMemoryDatabase();

const { DEFAULT_SETTINGS } = await import('../src/modules/settings/settings.defaults.js');
DEFAULT_SETTINGS.payrollRules.pfContributionBasis = 'CEILING';
const { STATUTORY_BLOCKS } = await import('../src/config/statutory.india.fy2026-27.js');
const FNF = await import('../src/config/fnf.india.js');
const fnfEngine = await import('../src/engines/fnf.engine.js');
const payrollEngine = await import('../src/engines/payroll.engine.js');
const { amountInWords } = await import('../src/utils/amountInWords.js');
const { roundMoney } = await import('../src/utils/currency.js');

const { createApp } = await import('../src/app.js');
const { setupAndLoadDemo: runSeed } = await import('../src/seed/seed.js');
const {
  Employee, Department, SalaryStructure, AttendanceRecord, LeaveRequest, BonusDeduction, AuditLog, Role, SystemSettings,
} = await import('../src/models/index.js');
const { FnfSettlement } = await import('../src/models/fnf.model.js');
const { invalidateSettingsCache } = await import('../src/modules/settings/settings.service.js');
const { PERMISSIONS, DEFAULT_ROLE_PERMISSIONS } = await import('../src/config/permissions.js');




let passed = 0;
let failed = 0;
const failures = [];
function record(name, ok, detail = '') {
  if (ok) { passed += 1; console.log(`  PASS  ${name}`); }
  else { failed += 1; failures.push(`${name} — ${detail}`); console.log(`  FAIL  ${name}\n        ${detail}`); }
}
function section(t) { console.log(`\n=== ${t} ===`); }
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.011;

class SeedDone extends Error {}
const realExit = process.exit.bind(process);
process.exit = () => { throw new SeedDone(); };
try { await runSeed(); } catch (e) { if (!(e instanceof SeedDone)) throw e; }
process.exit = realExit;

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
async function login(email, password = 'Password@123') {
  const r = await call('POST', '/auth/login', null, { email, password });
  return r.body?.data?.accessToken;
}

const SUPER = await login('eleanor.vance@company.com');
const HR = await login('marcus.sterling@company.com');
const HREXEC = await login('ethan.wright@company.com');
const PAY = await login('rachel.green@company.com');
const MGR = await login('sophia.chen@company.com');
const EMP = await login('david.kim@company.com');

// Deterministic calendar: Sat/Sun weekends, one holiday on Mon 2026-09-21. EL is encashable.
const current = await SystemSettings.findOne({ key: 'SYSTEM' }).lean();
await SystemSettings.updateOne({ key: 'SYSTEM' }, {
  $set: {
    attendanceRules: { ...current.attendanceRules, weekendDays: ['Saturday', 'Sunday'], holidays: [{ id: 'h-test', name: 'Test holiday', date: '2026-09-21' }] },
    leaveRules: { ...current.leaveRules, leaveTypes: current.leaveRules.leaveTypes.map((t) => ({ ...t, allowEncashment: t.code === 'EL' })) },
    payrollRules: { ...current.payrollRules, standardWorkDaysPerMonth: 22, lopCalculationBasis: 'WorkingDays', allowLossOfPayDeductions: true },
  },
});
await invalidateSettingsCache();

const engineering = await Department.findOne({ name: 'Engineering' }).lean();
let seq = 0;
async function leaver(fields, structure) {
  seq += 1;
  const e = await Employee.create({
    employeeCode: `FNF-${100 + seq}`, firstName: 'Leaver', lastName: `L${seq}`, email: `fnf.leaver${seq}@company.com`,
    department: engineering._id, designation: 'Analyst', esiEnhancedWageLimit: false, ...fields,
  });
  if (structure) await SalaryStructure.create({ employee: e._id, effectiveDate: '2019-01-01', ...structure });
  return e;
}

// A: resigned mid-month with LOP, EL balance, notice shortfall, adjustments.
const A = await leaver(
  { status: 'Separated', separationReason: 'Resigned', joinDate: '2019-06-01', resignationDate: '2026-08-20', exitDate: '2026-09-18', noticePeriodDays: 60 },
  { annualCTC: 480000, monthlyBaseSalary: 26000, hra: 10000, specialAllowance: 4000 }
);
await AttendanceRecord.create({ employee: A._id, date: '2026-09-08', status: 'Absent' });
await AttendanceRecord.create({ employee: A._id, date: '2026-09-09', status: 'Absent' });
await LeaveRequest.create({ employee: A._id, leaveType: 'EL', startDate: '2026-05-04', endDate: '2026-05-06', totalDays: 3, reason: 'Family visit', status: 'Fully Approved' });
const bonusAdj = await BonusDeduction.create({ employee: A._id, type: 'Bonus', category: 'Performance Bonus', amount: 10000, payrollCycle: '2026-09', status: 'Approved', reason: 'Q2' });
const loanAdj = await BonusDeduction.create({ employee: A._id, type: 'Deduction', category: 'Loan Repayment', amount: 2000, payrollCycle: '2026-09', status: 'Approved' });
// B: retired at month end, high earner (TDS, gratuity exemption, rounding).
const B = await leaver(
  { status: 'Separated', separationReason: 'Retired', joinDate: '2015-01-01', exitDate: '2026-08-31' },
  { annualCTC: 2400000, monthlyBaseSalary: 150000, hra: 50000 }
);
// C: absconded. D: terminated. E: still active (refused). F: separated with a future last day (not overdue).
const C = await leaver({ status: 'Separated', separationReason: 'Absconded', joinDate: '2024-01-01', exitDate: '2026-09-10' },
  { annualCTC: 360000, monthlyBaseSalary: 18000 });
const D = await leaver({ status: 'Separated', separationReason: 'Terminated', joinDate: '2016-04-01', exitDate: '2026-09-30' },
  { annualCTC: 600000, monthlyBaseSalary: 30000 });
const E = await leaver({ status: 'Active', joinDate: '2022-01-01' }, { annualCTC: 360000, monthlyBaseSalary: 18000 });
const F = await leaver({ status: 'Separated', separationReason: 'Retired', joinDate: '2010-01-01', exitDate: '2099-01-15' },
  { annualCTC: 360000, monthlyBaseSalary: 18000 });

const lineOf = (s, key) => (s?.computation?.lines ?? []).find((l) => l.key === key);

// ------------------------------------------------------------------ permissions
section('Permissions');
record('Default roles: HR Admin prepares, finance approves, both view; HR Executive has no F&F access',
  ['HR Admin', 'Super Admin'].every((r) => DEFAULT_ROLE_PERMISSIONS[r].includes(PERMISSIONS.FNF_PREPARE))
  && ['Payroll Manager', 'Super Admin'].every((r) => DEFAULT_ROLE_PERMISSIONS[r].includes(PERMISSIONS.FNF_APPROVE))
  && !DEFAULT_ROLE_PERMISSIONS['Payroll Manager'].includes(PERMISSIONS.FNF_PREPARE)
  && !DEFAULT_ROLE_PERMISSIONS['HR Admin'].includes(PERMISSIONS.FNF_APPROVE)
  && ['HR Admin', 'Payroll Manager', 'Super Admin'].every((r) => DEFAULT_ROLE_PERMISSIONS[r].includes(PERMISSIONS.FNF_VIEW))
  && !DEFAULT_ROLE_PERMISSIONS['HR Executive'].some((p) => p.startsWith('fnf.')));
let r = await call('GET', '/fnf', HREXEC);
record('HR Executive cannot list F&F (403)', r.status === 403, `${r.status}`);
r = await call('POST', '/fnf', HREXEC, { employeeId: String(A._id) });
record('HR Executive cannot create F&F (403)', r.status === 403, `${r.status}`);
r = await call('GET', '/fnf', EMP);
record('Employee cannot list F&F (403)', r.status === 403, `${r.status}`);
r = await call('GET', '/fnf', MGR);
record('Department manager cannot list F&F (403)', r.status === 403, `${r.status}`);
r = await call('POST', '/fnf', EMP, { employeeId: String(A._id) });
record('Employee cannot create F&F (403)', r.status === 403, `${r.status}`);
r = await call('POST', '/fnf', PAY, { employeeId: String(A._id) });
record('Finance (no fnf.prepare) cannot create F&F (403)', r.status === 403, `${r.status}`);
r = await call('GET', '/fnf', PAY);
record('Finance can list F&F', r.status === 200, `${r.status}`);

// ------------------------------------------------------------------ creation
section('Creation');
r = await call('POST', '/fnf', HR, { employeeId: String(E._id) });
record('An Active employee with no exit is refused (422)', r.status === 422 && /last working day/i.test(r.body?.message), `${r.status} ${r.body?.message}`);
r = await call('GET', '/fnf/eligible', HR);
const eligibleIds = (r.body?.data ?? []).map((x) => x.employeeId);
const seededLeaver = await Employee.findOne({ email: 'nathan.reid@company.com' }).lean();
record('The seeded resigned leaver is awaiting a Full & Final', seededLeaver?.status === 'Separated' && eligibleIds.includes(String(seededLeaver._id)));
record('Eligible list has the leavers and not the Active employee',
  [A, B, C, D, F].every((e) => eligibleIds.includes(String(e._id))) && !eligibleIds.includes(String(E._id)), JSON.stringify(eligibleIds.length));
r = await call('POST', '/fnf', HR, { employeeId: String(A._id) });
let fa = r.body?.data;
record('HR creates a Draft for a resigned leaver', r.status === 201 && fa?.status === 'Draft', `${r.status} ${r.body?.message}`);
r = await call('POST', '/fnf', HR, { employeeId: String(A._id) });
record('A second active F&F for the same employee is refused (409)', r.status === 409, `${r.status}`);

// ------------------------------------------------------------------ gating (nothing signed off)
section('Gating while config is unsigned');
record('Shipped config: every F&F block is unconfirmed', FNF.unconfirmedFnfBlocks().length === 4, JSON.stringify(FNF.unconfirmedFnfBlocks()));
record('Shipped config: gratuity ceiling and exemption caps are null (never invented)',
  FNF.FNF_GRATUITY.ceiling === null && FNF.FNF_TAX_EXEMPTIONS.gratuityExemptionCap === null && FNF.FNF_TAX_EXEMPTIONS.leaveEncashmentExemptionCap === null);
record('Draft still computes the salary lines', near(lineOf(fa, 'salary.basic')?.amount, 15600), JSON.stringify(lineOf(fa, 'salary.basic')));
const blockedKeys = (fa?.computation?.lines ?? []).filter((l) => l.blocked).map((l) => l.key);
record('…and shows gratuity, encashment, notice and statutory lines blocked with reasons',
  ['gratuity', 'leave.EL', 'noticeRecovery', 'pf', 'tds'].every((k) => blockedKeys.includes(k))
  && (fa.computation.lines.filter((l) => l.blocked)).every((l) => l.amount === null && l.blockedReasons.length > 0),
  JSON.stringify(blockedKeys));
record('…and totals say they are incomplete', fa?.computation?.totals?.complete === false && fa.computation.totals.blockedLineCount === blockedKeys.length);
r = await call('POST', `/fnf/${fa.id}/submit`, HR, {});
const missingFields = (r.body?.errors ?? []).map((e) => e.field);
record('Submit is refused with FNF_NOT_FINALISABLE', r.status === 422 && r.body?.code === 'FNF_NOT_FINALISABLE', `${r.status} ${r.body?.code}`);
record('…listing the payroll statutory blocks, F&F blocks and unset settings',
  ['PROVIDENT_FUND', 'INCOME_TAX_NEW_REGIME', 'FNF_GRATUITY.confirmed', 'FNF_GRATUITY.ceiling', 'FNF_TAX_EXEMPTIONS.gratuityExemptionCap',
    'fnfRules.noticePeriodDefaultDays', 'fnfRules.leaveEncashmentBasis'].every((f) => missingFields.includes(f)),
  JSON.stringify(missingFields));
record('…and the settlement stays Draft', (await FnfSettlement.findById(fa.id).lean()).status === 'Draft');
r = await call('GET', '/fnf/config-status', PAY);
record('Config status lists what finance must fill', r.status === 200 && r.body?.data?.problems?.length >= 10, `${r.status} ${r.body?.data?.problems?.length}`);

// ------------------------------------------------------------------ settings + sign-off
section('Settings validation and sign-off (in memory)');
r = await call('PUT', '/settings/fnfRules', SUPER, { ...DEFAULT_SETTINGS.fnfRules, noticeRecoveryDivisor: '31' });
record('An invalid divisor is refused by settings validation', r.status === 400 || r.status === 422, `${r.status}`);
r = await call('PUT', '/settings/fnfRules', SUPER, {
  ...DEFAULT_SETTINGS.fnfRules, noticePeriodDefaultDays: 30, noticeServedDayCount: 'CALENDAR_INCLUSIVE',
  noticeRecoveryBasis: 'BASIC', noticeRecoveryDivisor: '30', leaveEncashmentBasis: 'BASIC', leaveEncashmentDivisor: '26',
});
record('Super Admin saves the F&F rules', r.status === 200, `${r.status} ${r.body?.message}`);
for (const name of ['PROVIDENT_FUND', 'EMPLOYEE_STATE_INSURANCE', 'PROFESSIONAL_TAX_MP', 'INCOME_TAX_NEW_REGIME']) STATUTORY_BLOCKS[name].confirmed = true;
Object.assign(FNF.FNF_GRATUITY, { confirmed: true, partYearRounding: 'MONTHS_ABOVE', partYearMonthsThreshold: 6, wagesComponents: ['BASIC'], ceiling: 2000000 });
FNF.FNF_LEAVE_ENCASHMENT.confirmed = true;
FNF.FNF_NOTICE_RECOVERY.confirmed = true;
Object.assign(FNF.FNF_TAX_EXEMPTIONS, { confirmed: true, gratuityExemptionCap: 500000, leaveEncashmentExemptionCap: 2500000 });
record('Gate is clear once everything is signed and set', fnfEngine.finaliseGateProblems((await SystemSettings.findOne({ key: 'SYSTEM' }).lean()).fnfRules).length === 0);

// ------------------------------------------------------------------ computation A
section('Computation — resigned mid-month (A)');
r = await call('POST', `/fnf/${fa.id}/recompute`, HR);
fa = r.body?.data;
record('Recompute on Draft → complete', r.status === 200 && fa.computation.totals.complete === true,
  JSON.stringify((fa?.computation?.lines ?? []).filter((l) => l.blocked).map((l) => [l.key, l.blockedReasons])));
record('Basic pro-rated to the last working day: 26,000 × 18/30', near(lineOf(fa, 'salary.basic').amount, 15600) && /18\/30 days/.test(lineOf(fa, 'salary.basic').basis), lineOf(fa, 'salary.basic').basis);
record('Allowances pro-rated the same way', near(lineOf(fa, 'salary.hra').amount, 6000) && near(lineOf(fa, 'salary.special').amount, 2400));
record('LOP: 2 absent working days × (26,000 ÷ 22)', near(lineOf(fa, 'lop').amount, 2363.64) && /2 day\(s\) × ₹1,181\.82/.test(lineOf(fa, 'lop').basis), JSON.stringify(lineOf(fa, 'lop')));
record('Leave encashment: 15 unused EL days × (26,000 ÷ 26)', near(lineOf(fa, 'leave.EL').amount, 15000) && /15 day\(s\) × ₹1,000/.test(lineOf(fa, 'leave.EL').basis), lineOf(fa, 'leave.EL')?.basis);
record('Gratuity: 15/26 × 26,000 × 7 years (3 months does not round up)', near(lineOf(fa, 'gratuity').amount, 105000) && /× 7 year/.test(lineOf(fa, 'gratuity').basis), lineOf(fa, 'gratuity')?.basis);
record('Notice shortfall: (60 − 30 served) × (26,000 ÷ 30)', near(lineOf(fa, 'noticeRecovery').amount, 30 * 866.67) && /30 day\(s\) short/.test(lineOf(fa, 'noticeRecovery').basis), lineOf(fa, 'noticeRecovery')?.basis);
record('Approved, unapplied bonus is an earning; deduction adjustment a recovery',
  near(lineOf(fa, `adjustment.${bonusAdj._id}`)?.amount, 10000) && lineOf(fa, `adjustment.${bonusAdj._id}`).section === 'earning'
  && lineOf(fa, `adjustment.${loanAdj._id}`)?.section === 'deduction');
record('PF on the pro-rated basic at the ceiling', near(lineOf(fa, 'pf').amount, 1800), JSON.stringify(lineOf(fa, 'pf')));
record('ESI: not covered above the limit (enhanced limit recorded false)', lineOf(fa, 'esi')?.amount === 0, JSON.stringify(lineOf(fa, 'esi')));
record('Professional tax from the MP band', lineOf(fa, 'pt')?.amount === 125, JSON.stringify(lineOf(fa, 'pt')));

r = await call('POST', `/fnf/${fa.id}/lines`, HR, { kind: 'earning', type: 'reimbursement', amount: 5000, description: 'Travel claim', reference: 'EXP-77' });
record('HR adds a reimbursement line', r.status === 201, `${r.status} ${JSON.stringify(r.body?.errors ?? r.body?.message)}`);
r = await call('POST', `/fnf/${fa.id}/lines`, HR, { kind: 'recovery', type: 'asset', amount: 3000, description: 'Laptop not returned' });
fa = r.body?.data;
record('HR adds an asset recovery line', r.status === 201 && fa.manualLines.length === 2);
r = await call('POST', `/fnf/${fa.id}/lines`, HR, { kind: 'recovery', type: 'bonus', amount: 1, description: 'wrong type' });
record('A recovery line with an earning type is refused', r.status === 422, `${r.status}`);
r = await call('POST', `/fnf/${fa.id}/lines`, HR, { kind: 'earning', type: 'other', amount: 100, description: 'x' });
record('A line without a real description is refused', r.status === 422, `${r.status}`);
const sum = (sectionName) => roundMoney(fa.computation.lines.filter((l) => l.section === sectionName && !l.blocked).reduce((s, l) => s + l.amount, 0));
record('Totals reconcile with the lines', near(fa.computation.totals.totalEarnings, sum('earning')) && near(fa.computation.totals.totalDeductions, sum('deduction'))
  && near(fa.computation.totals.net, sum('earning') - sum('deduction')), JSON.stringify(fa.computation.totals));
record('Net payable is positive and spelled in words', fa.computation.totals.direction === 'PAYABLE'
  && fa.amountInWords === amountInWords(fa.computation.totals.netPayable) && /^Rupees .* Only$/.test(fa.amountInWords), fa.amountInWords);
record('Statement basis text shows dates as DD/MM/YYYY, never ISO keys',
  fa.computation.lines.every((l) => !/\d{4}-\d{2}-\d{2}/.test(l.basis ?? ''))
  && fa.computation.lines.some((l) => /\d{2}\/\d{2}\/\d{4}/.test(l.basis ?? '')),
  fa.computation.lines.map((l) => l.basis).filter((b) => /\d{4}-\d{2}-\d{2}/.test(b ?? '')).join(' | '));
const manualId = fa.manualLines.find((l) => l.type === 'asset').id;
r = await call('DELETE', `/fnf/${fa.id}/lines/${manualId}`, HR);
record('Removing a manual line recomputes', r.status === 200 && !lineOf(r.body.data, `manual.${manualId}`), `${r.status}`);

r = await call('POST', `/fnf/${fa.id}/forfeit-gratuity`, HR, { reason: 'Misconduct' });
record('Gratuity forfeiture is refused for a resignation', r.status === 422, `${r.status}`);
r = await call('POST', `/fnf/${fa.id}/waive-notice`, HR, {});
record('A waiver without a reason is refused', r.status === 422, `${r.status}`);
r = await call('POST', `/fnf/${fa.id}/waive-notice`, HR, { reason: 'Handover completed early, agreed by manager' });
fa = r.body?.data;
record('Notice waiver sets recovery to 0 and records who/when/why', r.status === 200 && lineOf(fa, 'noticeRecovery').amount === 0
  && /Waived by Marcus Sterling/.test(lineOf(fa, 'noticeRecovery').basis) && fa.noticeWaiver?.reason?.startsWith('Handover'), lineOf(fa, 'noticeRecovery')?.basis);

section('Revoking a waiver (Draft only)');
r = await call('POST', `/fnf/${fa.id}/revoke-waiver`, HR, {});
record('Revoking without a reason is refused (422)', r.status === 422, `${r.status}`);
r = await call('POST', `/fnf/${fa.id}/revoke-waiver`, PAY, { reason: 'Finance disagrees' });
record('Finance (no fnf.prepare) cannot revoke (403)', r.status === 403, `${r.status}`);
r = await call('POST', `/fnf/${fa.id}/revoke-waiver`, HR, { reason: 'Manager withdrew the early-release agreement' });
fa = r.body?.data;
record('Revoking the waiver clears it and the shortfall is recovered again', r.status === 200 && fa.noticeWaiver === null
  && near(lineOf(fa, 'noticeRecovery')?.amount, 30 * 866.67), `${r.status} ${lineOf(fa, 'noticeRecovery')?.basis}`);
const revokeTrail = (fa?.trail ?? []).find((t) => t.action === 'NoticeWaiverRevoked');
record('…and the trail keeps both the waiver and the revocation, naming the original',
  (fa?.trail ?? []).some((t) => t.action === 'NoticeRecoveryWaived' && /Handover/.test(t.note))
  && /Manager withdrew/.test(revokeTrail?.note ?? '') && /Handover completed early/.test(revokeTrail?.note ?? '') && revokeTrail?.by === 'Marcus Sterling',
  JSON.stringify(revokeTrail));
r = await call('POST', `/fnf/${fa.id}/revoke-waiver`, HR, { reason: 'Again' });
record('Revoking when nothing is waived is refused (409)', r.status === 409, `${r.status}`);
r = await call('POST', `/fnf/${fa.id}/revoke-forfeiture`, HR, { reason: 'Nothing to revoke' });
record('Revoking a forfeiture that does not exist is refused (409)', r.status === 409, `${r.status}`);
r = await call('POST', `/fnf/${fa.id}/waive-notice`, HR, { reason: 'Handover completed early, agreed by manager' });
fa = r.body?.data;
record('The waiver can be recorded again after a revocation', r.status === 200 && lineOf(fa, 'noticeRecovery')?.amount === 0, `${r.status}`);

// ------------------------------------------------------------------ computation B
section('Computation — retired high earner (B): rounding, exemption, TDS');
r = await call('POST', '/fnf', HR, { employeeId: String(B._id) });
const fb = r.body?.data;
record('HR Admin can prepare', r.status === 201, `${r.status} ${r.body?.message}`);
record('Full exit month is not pro-rated', near(lineOf(fb, 'salary.basic').amount, 150000) && /31\/31 days/.test(lineOf(fb, 'salary.basic').basis));
record('11 years 8 months rounds up to 12 (over 6 months)', near(lineOf(fb, 'gratuity').amount, roundMoney((150000 * 15 * 12) / 26)) && /× 12 year/.test(lineOf(fb, 'gratuity').basis), lineOf(fb, 'gratuity')?.basis);
record('No notice recovery on retirement', lineOf(fb, 'noticeRecovery').amount === 0 && /retirement/i.test(lineOf(fb, 'noticeRecovery').basis));
const gratB = roundMoney((150000 * 15 * 12) / 26);
const annualB = 200000 * 12;
const lumpB = roundMoney(gratB - 500000);
const t0 = payrollEngine.computeIncomeTaxNewRegime({ annualGrossIncome: annualB });
const t1 = payrollEngine.computeIncomeTaxNewRegime({ annualGrossIncome: annualB + lumpB });
record('TDS = month\'s salary tax + marginal tax on the taxable lump sum (gratuity above the exemption cap)',
  near(lineOf(fb, 'tds').amount, roundMoney(t0.monthlyTax + (t1.annualTax - t0.annualTax))),
  `${lineOf(fb, 'tds')?.amount} vs ${roundMoney(t0.monthlyTax + (t1.annualTax - t0.annualTax))} — ${lineOf(fb, 'tds')?.basis}`);
const savedCeiling = FNF.FNF_GRATUITY.ceiling;
FNF.FNF_GRATUITY.ceiling = 500000;
r = await call('POST', `/fnf/${fb.id}/recompute`, HR);
record('Gratuity is capped at the configured ceiling', near(lineOf(r.body.data, 'gratuity').amount, 500000) && /capped/.test(lineOf(r.body.data, 'gratuity').basis), lineOf(r.body.data, 'gratuity')?.basis);
FNF.FNF_GRATUITY.ceiling = savedCeiling;
await call('POST', `/fnf/${fb.id}/recompute`, HR);

section('Eligibility and forfeiture');
const short = await leaver({ status: 'Separated', separationReason: 'Resigned', joinDate: '2023-03-01', resignationDate: '2026-08-01', exitDate: '2026-08-31' },
  { annualCTC: 360000, monthlyBaseSalary: 18000 });
r = await call('POST', '/fnf', HR, { employeeId: String(short._id) });
record('Under the qualifying years → gratuity 0 with the reason', lineOf(r.body?.data, 'gratuity')?.amount === 0 && /Not eligible/.test(lineOf(r.body.data, 'gratuity').basis), lineOf(r.body?.data, 'gratuity')?.basis);
r = await call('POST', '/fnf', HR, { employeeId: String(D._id) });
let fd = r.body?.data;
record('Terminated: notice recovery not applied by default', lineOf(fd, 'noticeRecovery')?.amount === 0 && /Not applied for Terminated/.test(lineOf(fd, 'noticeRecovery').basis));
record('Terminated: gratuity payable until HR forfeits it', lineOf(fd, 'gratuity')?.amount > 0);
r = await call('POST', `/fnf/${fd.id}/forfeit-gratuity`, HR, { reason: 'Dismissed for proven fraud (inquiry report IR-12)' });
fd = r.body?.data;
record('Forfeiture records who, when and why and zeroes gratuity', r.status === 200 && lineOf(fd, 'gratuity').amount === 0
  && /Forfeited by Marcus Sterling/.test(lineOf(fd, 'gratuity').basis) && fd.gratuityForfeiture?.byId, lineOf(fd, 'gratuity')?.basis);
r = await call('POST', `/fnf/${fd.id}/revoke-forfeiture`, HR, { reason: 'Inquiry finding overturned on appeal' });
fd = r.body?.data;
record('Revoking the forfeiture restores the gratuity and keeps both on the trail', r.status === 200 && fd.gratuityForfeiture === null
  && lineOf(fd, 'gratuity')?.amount > 0
  && fd.trail.some((t) => t.action === 'GratuityForfeited')
  && fd.trail.some((t) => t.action === 'GratuityForfeitureRevoked' && /overturned/.test(t.note) && /inquiry report IR-12/.test(t.note)),
  `${r.status} ${JSON.stringify(fd?.trail?.map((t) => t.action))}`);

section('Absconded: on hold, release, net recoverable');
r = await call('POST', '/fnf', HR, { employeeId: String(C._id) });
let fc = r.body?.data;
record('Absconded → created OnHold', r.status === 201 && fc.status === 'OnHold' && fc.hold?.reason, `${r.status} ${fc?.status}`);
r = await call('POST', `/fnf/${fc.id}/submit`, HR, {});
record('An on-hold settlement cannot be submitted', r.status === 409, `${r.status}`);
r = await call('POST', `/fnf/${fc.id}/lines`, HR, { kind: 'recovery', type: 'asset', amount: 100, description: 'Phone' });
record('…nor edited', r.status === 409, `${r.status}`);
r = await call('POST', `/fnf/${fc.id}/release-hold`, HR, { reason: 'Employee contacted HR and returned the laptop' });
fc = r.body?.data;
record('HR releases the hold with a reason → Draft', r.status === 200 && fc.status === 'Draft' && fc.hold.releasedBy === 'Marcus Sterling' && fc.hold.releaseReason);
record('Absconded: notice recovery applied (no notice given → 0 served)', /0 served \(no notice recorded\)/.test(lineOf(fc, 'noticeRecovery')?.basis ?? ''), lineOf(fc, 'noticeRecovery')?.basis);
r = await call('POST', `/fnf/${fc.id}/lines`, HR, { kind: 'recovery', type: 'loan', amount: 500000, description: 'Outstanding housing loan', reference: 'LN-9' });
fc = r.body?.data;
record('Recoveries above earnings → net recoverable, never a silent negative payable',
  fc.computation.totals.direction === 'RECOVERABLE' && fc.computation.totals.netPayable === 0
  && near(fc.computation.totals.netRecoverable, -fc.computation.totals.net) && fc.amountInWords === amountInWords(fc.computation.totals.netRecoverable),
  JSON.stringify(fc.computation.totals));

// ------------------------------------------------------------------ workflow
section('Workflow');
r = await call('POST', `/fnf/${fa.id}/submit`, HR, { note: 'Ready' });
fa = r.body?.data;
record('HR submits A', r.status === 200 && fa.status === 'Submitted' && fa.submittedBy === 'Marcus Sterling', `${r.status} ${JSON.stringify(r.body?.errors ?? r.body?.message)}`);
r = await call('POST', `/fnf/${fa.id}/lines`, HR, { kind: 'earning', type: 'bonus', amount: 100, description: 'Late bonus' });
record('Frozen once submitted: lines refused (409)', r.status === 409, `${r.status}`);
r = await call('POST', `/fnf/${fa.id}/recompute`, HR);
record('Frozen once submitted: recompute refused (409)', r.status === 409, `${r.status}`);
r = await call('POST', `/fnf/${fa.id}/revoke-waiver`, HR, { reason: 'Too late' });
record('Frozen once submitted: revoking the waiver refused (409)', r.status === 409 && fa.noticeWaiver, `${r.status}`);
r = await call('POST', `/fnf/${fa.id}/approve`, HR, {});
record('HR cannot approve (403)', r.status === 403, `${r.status}`);
r = await call('POST', `/fnf/${fa.id}/return-to-draft`, PAY, { reason: 'Check the asset recovery with IT' });
record('Finance returns it to draft with a reason', r.status === 200 && r.body.data.status === 'Draft' && r.body.data.submittedBy === null, `${r.status}`);
r = await call('POST', `/fnf/${fa.id}/submit`, HR, {});
r = await call('POST', `/fnf/${fa.id}/approve`, PAY, { note: 'Checked' });
fa = r.body?.data;
record('Finance approves (a different person)', r.status === 200 && fa.status === 'Approved' && fa.approvedBy === 'Rachel Green', `${r.status} ${r.body?.message}`);
r = await call('POST', `/fnf/${fa.id}/mark-paid`, PAY, { paymentDate: '2026-09-24' });
record('Paid needs a payment reference', r.status === 422, `${r.status}`);
r = await call('POST', `/fnf/${fa.id}/mark-paid`, PAY, { paymentDate: '2099-01-01', paymentReference: 'UTR-FUTURE' });
record('A future payment date is refused (422) and the settlement stays Approved',
  r.status === 422 && (r.body?.errors ?? []).some((e) => e.field === 'paymentDate')
  && (await call('GET', `/fnf/${fa.id}`, PAY)).body?.data?.status === 'Approved', `${r.status} ${r.body?.message}`);
r = await call('POST', `/fnf/${fa.id}/mark-paid`, PAY, { paymentDate: '2026-09-24', paymentReference: 'UTR-123456' });
fa = r.body?.data;
record('Finance marks it paid with date and reference', r.status === 200 && fa.status === 'Paid' && fa.paymentDate === '2026-09-24' && fa.paymentReference === 'UTR-123456');
record('The settled adjustments are marked Applied', (await BonusDeduction.findById(bonusAdj._id).lean()).status === 'Applied'
  && (await BonusDeduction.findById(loanAdj._id).lean()).status === 'Applied');
record('Every transition is on the trail with who and when',
  ['Created', 'Submitted', 'ReturnedToDraft', 'Approved', 'Paid', 'NoticeRecoveryWaived'].every((a) => fa.trail.some((t) => t.action === a && t.by && t.at)),
  JSON.stringify(fa.trail.map((t) => t.action)));
r = await call('POST', `/fnf/${fa.id}/cancel`, HR, { reason: 'Mistake' });
record('A paid settlement cannot be cancelled', r.status === 409, `${r.status}`);

r = await call('POST', `/fnf/${fb.id}/submit`, SUPER, {});
record('Super Admin submits B', r.status === 200, `${r.status} ${JSON.stringify(r.body?.errors ?? r.body?.message)}`);
r = await call('POST', `/fnf/${fb.id}/approve`, SUPER, {});
record('The submitter cannot approve their own submission (403)', r.status === 403 && /different person/.test(r.body?.message), `${r.status} ${r.body?.message}`);
await FnfSettlement.updateOne({ _id: fb.id }, { $set: { submittedById: 'someone-else', preparedById: 'someone-else' } });
r = await call('POST', `/fnf/${fb.id}/approve`, SUPER, {});
record('…but a different Super Admin may', r.status === 200, `${r.status} ${r.body?.message}`);

r = await call('POST', `/fnf/${fd.id}/cancel`, HR, { reason: 'Duplicate created in error' });
record('HR cancels with a reason', r.status === 200 && r.body.data.status === 'Cancelled' && r.body.data.cancelReason);
r = await call('POST', '/fnf', HR, { employeeId: String(D._id) });
record('After cancellation a new F&F can be created', r.status === 201, `${r.status}`);

section('Gate re-checked at approval');
r = await call('POST', '/fnf', HR, { employeeId: String(F._id) });
const ff = r.body?.data;
await call('POST', `/fnf/${ff.id}/submit`, HR, {});
STATUTORY_BLOCKS.INCOME_TAX_NEW_REGIME.confirmed = false;
r = await call('POST', `/fnf/${ff.id}/approve`, PAY, {});
record('Approve refuses if a statutory block was unsigned since submission', r.status === 422 && (r.body?.errors ?? []).some((e) => e.field === 'INCOME_TAX_NEW_REGIME'), `${r.status}`);
STATUTORY_BLOCKS.INCOME_TAX_NEW_REGIME.confirmed = true;

// ------------------------------------------------------------------ dearness allowance
section('Dearness allowance (DA)');
{
  const { getSettings } = await import('../src/modules/settings/settings.service.js');
  const base = await getSettings({ fresh: true });
  const settings = { ...base, fnfRules: { ...base.fnfRules, leaveEncashmentBasis: 'BASIC_DA', noticeRecoveryBasis: 'BASIC_DA' } };
  const emp = { employeeCode: 'DA-1', joinDate: '2016-04-01', exitDate: '2026-09-30', separationReason: 'Resigned',
    resignationDate: '2026-09-01', noticePeriodDays: 60, esiEnhancedWageLimit: false };
  const structureOf = (da) => ({ annualCTC: 600000, monthlyBaseSalary: 30000, hra: 5000, ...(da === undefined ? {} : { dearnessAllowance: da }) });
  const savedWages = FNF.FNF_GRATUITY.wagesComponents;
  FNF.FNF_GRATUITY.wagesComponents = ['BASIC', 'DA'];
  const settle = (da) => fnfEngine.computeSettlement({ employee: emp, structure: structureOf(da), settings });

  const missing = settle(undefined);
  const daBlocked = (l) => l?.blocked && l.blockedReasons.some((x) => x.field === 'dearnessAllowance' && /DA is not recorded on the salary structure/.test(x.message));
  record('DA not recorded: gratuity on Basic + DA is blocked with the reason, not computed on basic',
    daBlocked(lineOf({ computation: missing }, 'gratuity')), JSON.stringify(lineOf({ computation: missing }, 'gratuity')));
  record('…and so are leave encashment and notice recovery on a Basic + DA basis',
    daBlocked(lineOf({ computation: missing }, 'leave.EL')) && daBlocked(lineOf({ computation: missing }, 'noticeRecovery')));
  record('…and no DA earning line is invented', !lineOf({ computation: missing }, 'salary.da'));

  const zero = settle(0);
  record('DA recorded as 0: Basic + 0 is used (gratuity 15/26 × 30,000 × 10 years)',
    near(lineOf({ computation: zero }, 'gratuity')?.amount, roundMoney((30000 * 15 * 10) / 26)) && /DA ₹0/.test(lineOf({ computation: zero }, 'gratuity')?.basis),
    lineOf({ computation: zero }, 'gratuity')?.basis);

  const withDa = settle(6000);
  record('DA recorded: gratuity on Basic + DA (15/26 × 36,000 × 10 years)',
    near(lineOf({ computation: withDa }, 'gratuity')?.amount, roundMoney((36000 * 15 * 10) / 26)), lineOf({ computation: withDa }, 'gratuity')?.basis);
  record('…leave encashment and notice recovery rates use Basic + DA',
    /₹1,384\.62 \(Basic ₹30,000 \+ DA ₹6,000 ÷ 26 days\)/.test(lineOf({ computation: withDa }, 'leave.EL')?.basis ?? '')
    && /Basic ₹30,000 \+ DA ₹6,000 ÷ 30 days/.test(lineOf({ computation: withDa }, 'noticeRecovery')?.basis ?? ''),
    `${lineOf({ computation: withDa }, 'leave.EL')?.basis} | ${lineOf({ computation: withDa }, 'noticeRecovery')?.basis}`);
  record('…and the exit-month salary carries a DA earning line', near(lineOf({ computation: withDa }, 'salary.da')?.amount, 6000));
  FNF.FNF_GRATUITY.wagesComponents = savedWages;

  const earn = (da) => payrollEngine.calculateEarnings({
    employee: emp, structure: structureOf(da), cycleKey: '2026-08', payrollRules: settings.payrollRules, attendanceRules: settings.attendanceRules,
  });
  const noDa = earn(undefined);
  const da = earn(2500);
  record('Payslip earnings: unrecorded DA stays null and adds nothing to gross', noDa.allowances.dearnessAllowance === null
    && near(noDa.grossSalary, 35000), JSON.stringify(noDa.allowances));
  record('Payslip earnings: recorded DA is an allowance included in gross', da.allowances.dearnessAllowance === 2500
    && near(da.grossSalary, 37500) && near(da.allowances.totalAllowances, 7500), JSON.stringify(da.allowances));

  // API: blank clears, a number records, an omitted field keeps the stored value.
  await SystemSettings.updateOne({ key: 'SYSTEM' }, { $set: { 'payrollRules.basicPercentOfCTC': 50 } });
  await invalidateSettingsCache();
  const target = String(E._id);
  r = await call('POST', '/payroll/salary-structures', SUPER, { employeeId: target, annualCTC: 360000, dearnessAllowance: 1500, reason: 'Role Change' });
  record('Saving a structure records DA', r.status === 200 && r.body?.data?.dearnessAllowance === 1500, `${r.status} ${JSON.stringify(r.body?.errors ?? r.body?.data?.dearnessAllowance)}`);
  r = await call('POST', '/payroll/salary-structures', SUPER, { employeeId: target, annualCTC: 360000 });
  record('…an omitted DA keeps the stored value', r.status === 200 && r.body?.data?.dearnessAllowance === 1500, `${r.body?.data?.dearnessAllowance}`);
  r = await call('POST', '/payroll/salary-structures', SUPER, { employeeId: target, annualCTC: 360000, dearnessAllowance: '' });
  record('…a blank DA is stored as not recorded (null), never 0', r.status === 200 && r.body?.data?.dearnessAllowance === null, `${r.body?.data?.dearnessAllowance}`);
  r = await call('POST', '/payroll/salary-structures', SUPER, { employeeId: target, annualCTC: 360000, dearnessAllowance: -5 });
  record('…a negative DA is refused', r.status === 422, `${r.status}`);
  await SystemSettings.updateOne({ key: 'SYSTEM' }, { $set: { 'payrollRules.basicPercentOfCTC': base.payrollRules.basicPercentOfCTC ?? null } });
  await invalidateSettingsCache();
}

// ------------------------------------------------------------------ due date
section('Due date and overdue');
record('2 working days after Fri 2026-09-18 skipping the weekend and the Mon holiday → Wed 2026-09-23',
  fnfEngine.addWorkingDays('2026-09-18', 2, { weekendDays: ['Saturday', 'Sunday'], holidays: [{ date: '2026-09-21' }] }) === '2026-09-23');
record('A carries that due date', fa.dueDate === '2026-09-23', fa.dueDate);
record('An unset rule gives no due date rather than a guess', fnfEngine.fnfDueDate('2026-09-18', { dueDateWorkingDays: null }, {}) === null);
r = await call('GET', '/fnf?overdue=true&limit=200', PAY);
const overdueIds = (r.body?.data ?? []).map((x) => x.id);
record('Overdue filter lists unpaid settlements past due, not paid ones', overdueIds.includes(fc.id) && !overdueIds.includes(fa.id)
  && (r.body.data ?? []).every((x) => x.overdue === true), JSON.stringify(overdueIds));
r = await call('GET', '/fnf?limit=200', HR);
record('The far-future leaver is not overdue', (r.body?.data ?? []).find((x) => x.id === ff.id)?.overdue === false);
r = await call('GET', `/fnf/${fa.id}`, PAY);
record('The detail read returns the statement, trail and words', r.status === 200 && r.body.data.computation.lines.length > 5
  && r.body.data.trail.length > 3 && /Only$/.test(r.body.data.amountInWords));
r = await call('GET', `/fnf/${fa.id}`, EMP);
record('…and is refused to an employee', r.status === 403, `${r.status}`);
r = await call('GET', '/fnf?limit=200', HR);
record('List rows carry totals but not the full statement',(r.body?.data ?? []).every((x) => !x.computation?.lines && !x.trail));
r = await call('GET', '/fnf/summary', HR);
record('Summary counts overdue settlements for HR/finance', r.status === 200 && r.body.data.overdue >= 1 && r.body.data.byStatus.Paid === 1, JSON.stringify(r.body?.data));
r = await call('GET', '/dashboard', PAY);
record('Dashboard carries the F&F counts for finance', r.status === 200 && typeof r.body?.data?.fnf?.overdue === 'number', JSON.stringify(r.body?.data?.fnf));
r = await call('GET', '/dashboard', EMP);
record('…and not for an employee', r.status === 200 && r.body?.data?.fnf === undefined);

// ------------------------------------------------------------------ audit
section('Audit');
const actions = new Set((await AuditLog.find({ action: { $regex: '^fnf\\.' } }).lean()).map((a) => a.action));
const expected = ['fnf.create', 'fnf.recompute', 'fnf.line_add', 'fnf.line_remove', 'fnf.notice_waive', 'fnf.gratuity_forfeit',
  'fnf.hold_release', 'fnf.submit', 'fnf.approve', 'fnf.return', 'fnf.paid', 'fnf.cancel', 'fnf.statement_read',
  'fnf.waiver_revoked', 'fnf.forfeiture_revoked'];
record('Every transition, waiver, forfeiture and release is audited', expected.every((a) => actions.has(a)), `missing ${expected.filter((a) => !actions.has(a))}`);
const waiveRow = await AuditLog.findOne({ action: 'fnf.notice_waive' }).lean();
record('…with the actor and the reason', waiveRow?.actorName === 'Marcus Sterling' && /Handover/.test(waiveRow.description) && waiveRow.page === '/payroll/fnf');
const revokeRow = await AuditLog.findOne({ action: 'fnf.waiver_revoked' }).lean();
const forfeitRevokeRow = await AuditLog.findOne({ action: 'fnf.forfeiture_revoked' }).lean();
record('Revocations are audited with the revoker, their reason and the original decision',
  revokeRow?.actorName === 'Marcus Sterling' && /Manager withdrew/.test(revokeRow.description) && /Handover/.test(revokeRow.description)
  && /overturned/.test(forfeitRevokeRow?.description ?? '') && /IR-12/.test(forfeitRevokeRow?.description ?? ''),
  `${revokeRow?.description} | ${forfeitRevokeRow?.description}`);

// ------------------------------------------------------------------ roles
section('F&F permissions on the roles db:setup stores');
const holds = async (role, perm) => ((await Role.findOne({ name: role }).lean())?.permissions ?? []).includes(perm);
record('HR Admin prepares and views, Payroll Manager approves and views',
  await holds('HR Admin', PERMISSIONS.FNF_PREPARE) && await holds('HR Admin', PERMISSIONS.FNF_VIEW) && !(await holds('HR Admin', PERMISSIONS.FNF_APPROVE))
  && await holds('Payroll Manager', PERMISSIONS.FNF_APPROVE) && await holds('Payroll Manager', PERMISSIONS.FNF_VIEW) && !(await holds('Payroll Manager', PERMISSIONS.FNF_PREPARE)));
record('HR Executive has no F&F permission', !(await holds('HR Executive', PERMISSIONS.FNF_VIEW)) && !(await holds('HR Executive', PERMISSIONS.FNF_PREPARE))
  && !(await holds('HR Executive', PERMISSIONS.FNF_APPROVE)) && await holds('HR Executive', PERMISSIONS.EMPLOYEES_VIEW));

console.log(`\n${'='.repeat(62)}`);
console.log(`  PASSED: ${passed}    FAILED: ${failed}`);
if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }
console.log('='.repeat(62));

await new Promise((res) => server.close(res));
realExit(failed ? 1 : 0);
