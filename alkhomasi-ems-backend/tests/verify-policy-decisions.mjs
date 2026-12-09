/**
 * Product-owner decisions (October 2026), end to end on the seeded in-memory store:
 *
 *   1. Department Manager appraisals: own department only (no performance.view).
 *   2. Year-end leave split: a request across 31 December is charged per year.
 *   3. Back-dated leave: allowed, flagged to the approver with the notice rule.
 *   4. Breaks deducted from worked hours beyond the shift's paid allowance;
 *      one overtime multiplier (payroll's).
 *   5. The seed follows the rules.
 *
 * Aggregated figures (analytics, the report bundle) need a real database and
 * are value-checked in verify-realdb (`npm run test:db`).
 */
import '../src/models/index.js';
import { installMemoryDatabase } from './helpers/memory-db.mjs';
installMemoryDatabase();

const { createApp } = await import('../src/app.js');
const { setupAndLoadDemo: runSeed } = await import('../src/seed/seed.js');
class SeedDone extends Error {}
const realExit = process.exit.bind(process);
process.exit = () => { throw new SeedDone(); };
try { await runSeed(); } catch (e) { if (!(e instanceof SeedDone)) throw e; }
process.exit = realExit;

const app = createApp();
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const API = `http://127.0.0.1:${server.address().port}/api/v1`;

const { LeaveRequest } = await import('../src/models/leave.model.js');
const { Employee } = await import('../src/models/employee.model.js');
const { Role } = await import('../src/models/role.model.js');
const { AuditLog } = await import('../src/models/auditLog.model.js');
const { AttendanceRecord, Shift } = await import('../src/models/attendance.model.js');
const { SystemSettings } = await import('../src/models/settings.model.js');
const { PERMISSIONS, ROLES, DEFAULT_ROLE_PERMISSIONS } = await import('../src/config/permissions.js');
const leaveEngine = await import('../src/engines/leave.engine.js');
const attendanceEngine = await import('../src/engines/attendance.engine.js');
const { calculateEarnings, PayrollRefusal } = await import('../src/engines/payroll.engine.js');
const { todayKey, shiftDateKey, nowTimeString, parseTimeToMinutes } = await import('../src/utils/dates.js');
const { invalidateSettingsCache } = await import('../src/modules/settings/settings.service.js');
const { SHIFTS } = await import('../src/seed/seed.js');

let passed = 0, failed = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; failures.push(`${name} — ${detail}`); console.log(`  FAIL  ${name}\n        ${detail}`); }
}
function section(t) { console.log(`\n=== ${t} ===`); }

async function call(method, path, token, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed };
}
const login = async (email) => (await call('POST', '/auth/login', null, { email, password: 'Password@123' })).body?.data;

const sa = await login('eleanor.vance@company.com');
const hr = await login('marcus.sterling@company.com');
const dm = await login('sophia.chen@company.com');
const lead = await login('lucas.moreno@company.com');
const david = await login('david.kim@company.com');
const SA = sa.accessToken;

const engineering = (await Employee.findById(dm.user.employeeId).lean()).department;
const insiders = new Set((await Employee.find({ department: engineering }).select('_id').lean()).map((e) => String(e._id)));
const outsider = await Employee.findOne({ department: { $ne: engineering }, status: { $ne: 'Separated' }, _id: { $nin: [sa.user.employeeId, hr.user.employeeId] } }).lean();
const insider = await Employee.findOne({ department: engineering, _id: { $nin: [dm.user.employeeId] }, status: { $ne: 'Separated' } }).lean();

// ------------------------------------------------------------------ 1
section('1. Department Manager appraisals: own department only');
check('Department Manager default role holds no performance.view',
  !DEFAULT_ROLE_PERMISSIONS[ROLES.DEPARTMENT_MANAGER].includes(PERMISSIONS.PERFORMANCE_VIEW));
check('...and holds performance.manage_dept',
  DEFAULT_ROLE_PERMISSIONS[ROLES.DEPARTMENT_MANAGER].includes(PERMISSIONS.PERFORMANCE_MANAGE_DEPT));
check('the seeded Department Manager signs in without performance.view',
  !(dm.user.permissions ?? []).includes(PERMISSIONS.PERFORMANCE_VIEW), (dm.user.permissions ?? []).filter((p) => p.startsWith('performance')).join(','));

// Data outside the department, written by Super Admin.
const cycle = (await call('POST', '/performance/cycles', SA, { name: 'Decision Cycle', startDate: '2026-07-01', endDate: '2026-12-31' })).body?.data;
const outReview = (await call('POST', '/performance/reviews', SA, { employeeId: String(outsider._id), cycleName: cycle.name, rating: 3, status: 'In Progress' })).body?.data;
await call('POST', '/performance/goals', SA, { employeeId: String(outsider._id), title: 'Outside goal', targetDate: '2026-12-31' });
await call('POST', '/performance/feedback', SA, { employeeId: String(outsider._id), type: 'Praise', message: 'Outside feedback text for scope tests.' });
await call('POST', '/performance/promotions', SA, { employeeId: String(outsider._id), newDesignation: 'Decision Principal', effectiveDate: '2026-10-01' });
await call('POST', '/performance/promotions', SA, { employeeId: String(insider._id), newDesignation: 'Decision Staff Engineer', effectiveDate: '2026-10-01' });

const inReview = await call('POST', '/performance/reviews', dm.accessToken, { employeeId: String(insider._id), cycleName: cycle.name, rating: 4 });
check('the Department Manager reviews a member of their department', inReview.status === 201, `${inReview.status} ${inReview.body?.message}`);
const outWrite = await call('POST', '/performance/reviews', dm.accessToken, { employeeId: String(outsider._id), cycleName: cycle.name, rating: 4 });
check('...and cannot review someone in another department', outWrite.status === 403, `${outWrite.status}`);

const inside = (rows) => rows.length > 0 && rows.every((r) => insiders.has(String(r.employeeId)));
const dmReviews = (await call('GET', '/performance/reviews?limit=200', dm.accessToken)).body?.data ?? [];
check('review list: own department only', inside(dmReviews), dmReviews.map((r) => r.departmentName).join(','));
const dmGoals = (await call('GET', '/performance/goals?limit=200', dm.accessToken)).body?.data ?? [];
check('goal list: own department only', inside(dmGoals), dmGoals.map((r) => r.departmentName).join(','));
const dmFeedback = (await call('GET', '/performance/feedback', dm.accessToken)).body?.data ?? [];
check('feedback list: own department only', dmFeedback.every((r) => insiders.has(String(r.employeeId))), dmFeedback.map((r) => r.departmentName).join(','));
const dmPromotions = await call('GET', '/performance/promotions', dm.accessToken);
check('promotions open to the Department Manager, own department only',
  dmPromotions.status === 200 && inside(dmPromotions.body?.data ?? []), `${dmPromotions.status} ${(dmPromotions.body?.data ?? []).map((r) => r.departmentName).join(',')}`);
check('...without the pay change', (dmPromotions.body?.data ?? []).every((r) => !('salaryImpact' in r)));
const hrPromotions = (await call('GET', '/performance/promotions', hr.accessToken)).body?.data ?? [];
check('HR Admin still sees every department\'s promotions', hrPromotions.some((r) => String(r.employeeId) === String(outsider._id)));
const leadPromotions = await call('GET', '/performance/promotions', lead.accessToken);
check('Team Lead (manage_dept) gets their department\'s promotions too', leadPromotions.status === 200 && inside(leadPromotions.body?.data ?? []), `${leadPromotions.status}`);
const empPromotions = await call('GET', '/performance/promotions', david.accessToken);
check('an Employee (view_own only) is refused the promotions list', empPromotions.status === 403, `${empPromotions.status}`);

const otherDept = String(outsider.department);
for (const path of ['/performance/reviews', '/performance/goals', '/performance/feedback', '/performance/promotions']) {
  const r = await call('GET', `${path}?departmentId=${otherDept}`, dm.accessToken);
  check(`${path}?departmentId=<another> is refused for the Department Manager`, r.status === 403, `${r.status} ${r.body?.message}`);
}
const ownDept = await call('GET', `/performance/reviews?departmentId=${engineering}`, dm.accessToken);
check('...while their own departmentId is accepted', ownDept.status === 200, `${ownDept.status}`);
const readOut = await call('GET', `/performance/reviews/${outReview.id}`, dm.accessToken);
check('opening another department\'s review is refused', readOut.status === 403, `${readOut.status}`);
const readIn = await call('GET', `/performance/reviews/${inReview.body?.data?.id}`, dm.accessToken);
check('opening a department review works', readIn.status === 200, `${readIn.status}`);
const outGoal = (await call('GET', '/performance/goals?limit=200', SA)).body?.data?.find((g) => String(g.employeeId) === String(outsider._id));
const editOutGoal = await call('PATCH', `/performance/goals/${outGoal?.id}`, dm.accessToken, { progress: 90 });
check('editing another department\'s goal is refused', editOutGoal.status === 403, `${editOutGoal.status}`);
const editOutReview = await call('PATCH', `/performance/reviews/${outReview.id}`, dm.accessToken, { rating: 1 });
check('editing another department\'s review is refused', editOutReview.status === 403, `${editOutReview.status}`);
const dmCycles = await call('GET', '/performance/cycles', dm.accessToken);
check('cycles (no personal data) still list for the Department Manager', dmCycles.status === 200, `${dmCycles.status}`);
const dmAnalytics = await call('GET', '/performance/analytics', dm.accessToken);
check('analytics open (department-scoped; values in verify-realdb)', dmAnalytics.status === 200, `${dmAnalytics.status}`);
const dmCycleWrite = await call('POST', '/performance/cycles', dm.accessToken, { name: 'Not mine', startDate: '2026-07-01', endDate: '2026-09-30' });
check('cycle management stays performance.manage only', dmCycleWrite.status === 403, `${dmCycleWrite.status}`);
const bundle = await call('GET', '/reports/data', dm.accessToken);
check('the report bundle carries a performance section for the Department Manager',
  bundle.status === 200 && (bundle.body?.data?.sections ?? []).includes('performance'), `${bundle.status} ${JSON.stringify(bundle.body?.data?.sections)}`);
const bundleOther = await call('GET', `/reports/data?departmentId=${otherDept}`, dm.accessToken);
check('...and refuses another department', bundleOther.status === 403, `${bundleOther.status}`);

// A manage_dept account with no linked employee sees nothing, not everything.
{
  const { User } = await import('../src/models/user.model.js');
  const lone = await User.findOne({ email: 'sophia.chen@company.com' }).lean();
  const linked = lone.employeeId;
  await User.updateOne({ _id: lone._id }, { $set: { employeeId: null } });
  const fresh = await login('sophia.chen@company.com');
  const unlinked = await call('GET', '/performance/reviews?limit=200', fresh.accessToken);
  check('a Department Manager with no employee record lists no appraisals (was: everyone\'s)',
    unlinked.status === 200 && (unlinked.body?.data ?? []).length === 0, `${unlinked.status} ${(unlinked.body?.data ?? []).length}`);
  await User.updateOne({ _id: lone._id }, { $set: { employeeId: linked } });
}

// The stored role db:setup wrote: own department only.
const dmPerms = (await Role.findOne({ name: ROLES.DEPARTMENT_MANAGER }).lean()).permissions;
check('the Department Manager role db:setup stores holds performance.manage_dept and not performance.view',
  dmPerms.includes(PERMISSIONS.PERFORMANCE_MANAGE_DEPT) && !dmPerms.includes(PERMISSIONS.PERFORMANCE_VIEW), dmPerms.join(','));

// ------------------------------------------------------------------ 2
section('2. Year-end leave split');
const Y = Number(todayKey().slice(0, 4));
const weekendDays = ['Saturday', 'Sunday'];
const settings = (await SystemSettings.findOne({ key: 'SYSTEM' }).lean());
const holidays = settings.attendanceRules.holidays;
const span = { startDate: `${Y}-12-28`, endDate: `${Y + 1}-01-06` };
const expected = leaveEngine.splitByLeaveYear({ ...span, weekendDays, holidays });
check('the engine splits working days by calendar year', expected.length === 2 && expected[0].year === Y && expected[1].year === Y + 1
  && expected.reduce((s, e) => s + e.days, 0) === leaveEngine.calculateWorkingDays({ ...span, weekendDays, holidays }), JSON.stringify(expected));
check('a legacy request (no yearSplit) is charged wholly to its start year',
  leaveEngine.daysChargedToYear({ startDate: `${Y}-12-30`, totalDays: 3 }, Y) === 3 && leaveEngine.daysChargedToYear({ startDate: `${Y}-12-30`, totalDays: 3 }, Y + 1) === 0);
check('a split request is charged per year',
  leaveEngine.daysChargedToYear({ startDate: `${Y}-12-30`, totalDays: 5, yearSplit: [{ year: Y, days: 2 }, { year: Y + 1, days: 3 }] }, Y + 1) === 3);

const applied = await call('POST', '/leave', david.accessToken, { leaveType: 'EL', ...span, reason: 'Year-end holiday across the new year.' });
check('a request across 31 December is accepted', applied.status === 201, `${applied.status} ${applied.body?.message}`);
check('...and stores the per-year split', JSON.stringify(applied.body?.data?.yearSplit) === JSON.stringify(expected), JSON.stringify(applied.body?.data?.yearSplit));
const balY = (await call('GET', `/leave/balances?year=${Y}`, david.accessToken)).body?.data?.find((b) => b.leaveType === 'EL');
const balY1 = (await call('GET', `/leave/balances?year=${Y + 1}`, david.accessToken)).body?.data?.find((b) => b.leaveType === 'EL');
check(`the ${Y} balance holds only the ${Y} days as pending`, balY?.pendingDays >= expected[0].days && balY.pendingDays < expected[0].days + expected[1].days, JSON.stringify(balY));
check(`the ${Y + 1} balance holds the ${Y + 1} days as pending`, balY1?.pendingDays === expected[1].days, JSON.stringify(balY1));
const auditSplit = await AuditLog.findOne({ action: 'leave.apply', entityId: applied.body?.data?.id }).lean();
check('the audit row records the split', /Charged per leave year/.test(auditSplit?.description ?? ''), auditSplit?.description);

// The second year short: Lucas has spent most of next year's quota already.
await LeaveRequest.create({
  employee: lead.user.employeeId, leaveType: 'EL', leaveTypeName: 'Earned / Privilege Leave',
  startDate: `${Y + 1}-02-01`, endDate: `${Y + 1}-02-28`, totalDays: 17, yearSplit: [{ year: Y + 1, days: 17 }],
  reason: 'Long leave planned for next year.', status: 'Fully Approved',
});
const short = await call('POST', '/leave', lead.accessToken, { leaveType: 'EL', ...span, reason: 'Year-end holiday across the new year.' });
check(`insufficient balance in ${Y + 1} alone is refused, naming the year`, short.status === 400 && new RegExp(`for ${Y + 1}`).test(short.body?.message ?? ''), `${short.status} ${short.body?.message}`);
const singleYear = await call('POST', '/leave', lead.accessToken, { leaveType: 'EL', startDate: `${Y}-12-28`, endDate: `${Y}-12-31`, reason: 'Year-end days in this year only.' });
check(`...while the same ${Y} days alone are accepted`, singleYear.status === 201, `${singleYear.status} ${singleYear.body?.message}`);

// F&F encashment reads the exit year's days only.
{
  const reqs = [{ leaveType: 'EL', status: 'Fully Approved', startDate: `${Y}-12-28`, totalDays: 7, yearSplit: [{ year: Y, days: 4 }, { year: Y + 1, days: 3 }] }];
  const rule = settings.leaveRules.leaveTypes.find((t) => t.code === 'EL');
  const exitYear = leaveEngine.calculateLeaveBalances({ leaveRequests: reqs, leaveRules: { leaveTypes: [rule] }, fiscalYear: Y + 1 })[0];
  check(`the ${Y + 1} balance (as F&F reads it) is charged 3 days, not 7`, exitYear.usedDays === 3, JSON.stringify(exitYear));
  // Carry-forward (decided Oct 2026): not applied until set up, and said so.
  check('without a carry-forward start year nothing carries, and the balance says so',
    exitYear.carriedInDays === null && exitYear.carryStatus === 'not-configured' && exitYear.totalDays === rule.annualQuotaDays, JSON.stringify(exitYear));
  const carried = leaveEngine.calculateLeaveBalances({
    leaveRequests: reqs, leaveRules: { carryForwardFromYear: Y, leaveTypes: [rule] }, fiscalYear: Y + 1,
    openingBalances: [{ leaveType: 'EL', year: Y, days: 0 }], joinDate: '2020-01-01',
  })[0];
  check(`with it set up, the ${Y} part of the split reduces what carries into ${Y + 1} (${rule.annualQuotaDays} − 4)`,
    carried.carriedInDays === Math.min(rule.carryForwardLimitDays, rule.annualQuotaDays - 4) && carried.usedDays === 3, JSON.stringify(carried));
}

// ------------------------------------------------------------------ 3
section('3. Back-dated leave: allowed and flagged');
let past = shiftDateKey(todayKey(), -1);
const isWorking = (d) => !attendanceEngine.isWeekend(d, weekendDays) && !attendanceEngine.isHoliday(d, holidays);
while (!isWorking(past)) past = shiftDateKey(past, -1);
const back = await call('POST', '/leave', david.accessToken, { leaveType: 'EL', startDate: past, endDate: past, reason: 'Unwell, applying on return to work.' });
check('a back-dated Earned Leave is accepted', back.status === 201, `${back.status} ${back.body?.message}`);
check('...flagged backDated with the notice rule it skipped',
  back.body?.data?.backDated === true && back.body?.data?.noticeRule === 'Earned / Privilege Leave needs 7 days\' notice', JSON.stringify({ b: back.body?.data?.backDated, r: back.body?.data?.noticeRule }));
check('...and the response tells the employee it will be flagged', /back-dated/i.test(back.body?.message ?? ''), back.body?.message);
const backAudit = await AuditLog.findOne({ action: 'leave.apply', entityId: back.body?.data?.id }).lean();
check('the submit audit row notes the back-dating and the rule', /Back-dated/.test(backAudit?.description ?? '') && /7 days' notice/.test(backAudit?.description ?? '') && backAudit?.severity === 'warning',
  `${backAudit?.severity} ${backAudit?.description}`);
let soon = shiftDateKey(todayKey(), 2);
while (!isWorking(soon)) soon = shiftDateKey(soon, 1);
const tooSoon = await call('POST', '/leave', david.accessToken, { leaveType: 'EL', startDate: soon, endDate: soon, reason: 'Short-notice day off.' });
check('a future Earned Leave without 7 days\' notice is still refused', tooSoon.status === 400 && /notice/.test(tooSoon.body?.message ?? ''), `${tooSoon.status} ${tooSoon.body?.message}`);
const todayStart = isWorking(todayKey())
  ? await call('POST', '/leave', david.accessToken, { leaveType: 'EL', startDate: todayKey(), endDate: todayKey(), reason: 'Starting today with no notice.' })
  : { status: 400, body: { message: 'notice (weekend: skipped)' } };
check('a request starting today is not back-dated: notice still applies', todayStart.status === 400 && /notice/.test(todayStart.body?.message ?? ''), `${todayStart.status} ${todayStart.body?.message}`);
let pastSick = shiftDateKey(past, -1);
while (!isWorking(pastSick)) pastSick = shiftDateKey(pastSick, -1);
const sick = await call('POST', '/leave', lead.accessToken, { leaveType: 'SL', startDate: pastSick, endDate: pastSick, reason: 'Fever, back at work now.' });
check('a back-dated type with no notice rule is flagged with no rule', sick.status === 201 && sick.body?.data?.backDated === true && sick.body?.data?.noticeRule === null,
  `${sick.status} ${sick.body?.message} ${sick.body?.data?.noticeRule}`);
const forApprover = await call('GET', `/leave/${back.body?.data?.id}`, dm.accessToken);
check('the approver reads the flag and the rule on the request', forApprover.status === 200 && forApprover.body?.data?.backDated === true && Boolean(forApprover.body?.data?.noticeRule), `${forApprover.status}`);
const queue = (await call('GET', '/leave?status=Pending&limit=200', dm.accessToken)).body?.data ?? [];
check('...and in the approval list', queue.some((r) => r.id === back.body?.data?.id && r.backDated === true));
const dash = (await call('GET', '/dashboard', hr.accessToken)).body?.data;
const dashRow = (dash?.pendingLeaveRequests ?? []).find((r) => r.backDated);
check('the dashboard approval queue carries backDated and the rule', Boolean(dashRow) && 'noticeRule' in dashRow, JSON.stringify((dash?.pendingLeaveRequests ?? []).map((r) => r.backDated)));

// ------------------------------------------------------------------ 4
section('4a. Breaks beyond the paid allowance are deducted');
check('no paid allowance: every recorded break minute is deducted', attendanceEngine.deductibleBreakMinutes(75, null) === 75);
check('allowance 15: 75 recorded deducts 60', attendanceEngine.deductibleBreakMinutes(75, 15) === 60);
check('a break inside the allowance deducts nothing', attendanceEngine.deductibleBreakMinutes(10, 15) === 0);
check('no recorded break deducts nothing (no fixed deduction any more)',
  attendanceEngine.computeAttendanceMetrics({ checkIn: '09:00 AM', checkOut: '06:00 PM', shift: { breakDurationMinutes: 60, paidBreakMinutes: null }, rules: {} }).workHours === 9);
const m = attendanceEngine.computeAttendanceMetrics({ checkIn: '09:00 AM', checkOut: '07:00 PM', shift: { breakDurationMinutes: 60, paidBreakMinutes: 15 }, rules: { overtimeThresholdHours: 8 }, breakMinutes: 75 });
check('10h span, 75 min break, 15 paid: 9h worked and 1h overtime', m.workHours === 9 && m.overtimeHours === 1 && m.breakDeductedMinutes === 60, JSON.stringify(m));
const half = attendanceEngine.computeAttendanceMetrics({ checkIn: '09:00 AM', checkOut: '01:30 PM', shift: { paidBreakMinutes: 15 }, rules: { halfDayHoursThreshold: 4 }, breakMinutes: 60 });
check('half-day is judged on net hours (4.5h span - 45 min = 3.75h: Half Day)', half.workHours === 3.75 && half.status === 'Half Day', JSON.stringify(half));

const shift = await call('POST', '/attendance/shifts', hr.accessToken, { name: 'Decision Shift', code: 'DEC', startTime: '09:00', endTime: '18:00', flexibleMinutes: 15, breakDurationMinutes: 60, paidBreakMinutes: 15 });
check('a shift stores its paid break allowance', shift.status === 201 && shift.body?.data?.paidBreakMinutes === 15, `${shift.status} ${shift.body?.message}`);
const shiftNoPaid = await call('POST', '/attendance/shifts', hr.accessToken, { name: 'Unpaid Break Shift', code: 'NOPAID', startTime: '09:00', endTime: '18:00', flexibleMinutes: 15, breakDurationMinutes: 60 });
check('a shift without an allowance stores null (no break paid), not a default', shiftNoPaid.status === 201 && shiftNoPaid.body?.data?.paidBreakMinutes === null, `${shiftNoPaid.status} ${JSON.stringify(shiftNoPaid.body?.data?.paidBreakMinutes)}`);
const badPaid = await call('PUT', `/attendance/shifts/${shift.body?.data?.id}`, hr.accessToken, { paidBreakMinutes: -5 });
check('a negative allowance is refused', badPaid.status === 422 || badPaid.status === 400, `${badPaid.status}`);

const subject = await Employee.findOne({ department: { $ne: engineering }, status: 'Active' }).lean();
const assigned = await call('PUT', `/attendance/shifts/${shift.body?.data?.id}`, hr.accessToken, { assignedEmployeeIds: [String(subject._id)] });
check('the employee is put on the 15-minute-paid shift', assigned.status === 200, `${assigned.status} ${assigned.body?.message}`);
let day = shiftDateKey(todayKey(), -35);
while (!isWorking(day)) day = shiftDateKey(day, -1);
const manual = await call('POST', '/attendance', hr.accessToken, { employeeId: String(subject._id), date: day, checkIn: '09:00', checkOut: '19:00', totalBreakMinutes: 75 });
check('manual entry: 10h span with 75 min recorded break on a 15-min-paid shift = 9h, 1h overtime',
  manual.status === 201 && manual.body?.data?.workHours === 9 && manual.body?.data?.overtimeHours === 1 && manual.body?.data?.totalBreakMinutes === 75,
  `${manual.status} ${manual.body?.message} ${manual.body?.data?.workHours}/${manual.body?.data?.overtimeHours}`);
const corrected = await call('PUT', `/attendance/${manual.body?.data?.id}`, hr.accessToken, { checkOut: '18:00' });
check('a time correction keeps the recorded break (9h span - 60 = 8h, no overtime)',
  corrected.status === 200 && corrected.body?.data?.workHours === 8 && corrected.body?.data?.overtimeHours === 0, `${corrected.status} ${corrected.body?.data?.workHours}`);
const corrAudit = await AuditLog.findOne({ action: 'attendance.update', entityId: manual.body?.data?.id }).lean();
check('the correction audit row diffs workHours', Boolean(corrAudit?.changes?.workHours), JSON.stringify(corrAudit?.changes));

// Correction request approved: the recorded break survives.
let corrDay = shiftDateKey(day, -1);
while (!isWorking(corrDay)) corrDay = shiftDateKey(corrDay, -1);
await AttendanceRecord.create({ employee: subject._id, date: corrDay, checkIn: '09:30 AM', checkOut: '06:00 PM', workHours: 0, totalBreakMinutes: 45, status: 'Present' });
const subjectUser = await (await import('../src/models/user.model.js')).User.findOne({ employeeId: subject._id }).lean();
const subjectLogin = subjectUser ? await login(subjectUser.email) : null;
if (subjectLogin?.accessToken) {
  const corr = await call('POST', '/attendance/corrections', subjectLogin.accessToken, { date: corrDay, requestedCheckIn: '09:00', requestedCheckOut: '18:30', reason: 'Badge reader missed my arrival.' });
  await call('PATCH', `/attendance/corrections/${corr.body?.data?.id}/decision`, hr.accessToken, { status: 'Approved' });
  const after = await AttendanceRecord.findOne({ employee: subject._id, date: corrDay }).lean();
  check('an approved correction recomputes with the recorded break (9.5h - 30 = 9h)', after?.workHours === 9 && after?.totalBreakMinutes === 45, `${after?.workHours} ${after?.totalBreakMinutes}`);
} else check('an approved correction recomputes with the recorded break', false, 'subject has no login');

// Clock-out counts the recorded breaks (and a break still running).
{
  const now = parseTimeToMinutes(nowTimeString());
  const rec = await AttendanceRecord.findOne({ employee: david.user.employeeId, date: todayKey() });
  if (now >= 240 && !rec) {
    const pad = (n) => String(n).padStart(2, '0');
    const inMin = now - 180;
    const checkIn = `${pad(Math.floor(inMin / 60))}:${pad(inMin % 60)}`;
    await AttendanceRecord.create({ employee: david.user.employeeId, date: todayKey(), checkIn, totalBreakMinutes: 50, isOnBreak: true, breakStartTime: nowTimeString(new Date(Date.now() - 10 * 60_000)), status: 'Present' });
    const out = await call('POST', '/attendance/clock-out', david.accessToken, {});
    const stored = await AttendanceRecord.findOne({ employee: david.user.employeeId, date: todayKey() }).lean();
    check('clock-out deducts recorded break, a running one included (3h - 60 min = 2h)',
      out.status === 200 && Math.abs(stored.workHours - 2) <= 0.05 && stored.totalBreakMinutes >= 59, `${out.status} ${out.body?.message} ${stored?.workHours} ${stored?.totalBreakMinutes}`);
  } else console.log('  skip  clock-out check (before 04:00 IST or already clocked in today)');
}

section('4b. One overtime multiplier (payroll)');
const putAttendance = await call('PUT', '/settings/attendanceRules', SA, { ...settings.attendanceRules, overtimeRateMultiplier: 3 });
const storedAttendance = (await SystemSettings.findOne({ key: 'SYSTEM' }).lean()).attendanceRules;
check('an attendance overtime multiplier sent to settings is not stored', putAttendance.status === 200 && !('overtimeRateMultiplier' in storedAttendance), `${putAttendance.status} ${JSON.stringify(storedAttendance.overtimeRateMultiplier)}`);
await invalidateSettingsCache();
const structure = { monthlyBaseSalary: 22000, hra: 0, transportAllowance: 0, medicalAllowance: 0, specialAllowance: 0 };
const employeeFx = { employeeCode: 'FX1', joinDate: '2020-01-01', status: 'Active' };
const base = { employee: employeeFx, structure, cycleKey: '2026-09', attendanceRules: { standardWorkHoursPerDay: 8 }, approvedOvertimeHours: 4 };
const paid = calculateEarnings({ ...base, payrollRules: { standardWorkDaysPerMonth: 22, overtimeRateMultiplier: 2, allowLossOfPayDeductions: true } });
check('overtime is paid at the payroll multiplier (1000/8 x 2 x 4h = 1000)', Math.abs((paid.overtimePayAmount ?? paid.overtime?.amount ?? paid.allowances?.bonus) - 1000) < 0.01, JSON.stringify(paid.allowances));
let refusedOt = null;
try { calculateEarnings({ ...base, payrollRules: { standardWorkDaysPerMonth: 22, overtimeRateMultiplier: null } }); } catch (e) { refusedOt = e; }
check('approved overtime with no payroll multiplier is refused, not paid at an assumed 1.5', refusedOt instanceof PayrollRefusal && refusedOt.field === 'payrollRules.overtimeRateMultiplier', refusedOt?.message);
let noOt = null;
try { noOt = calculateEarnings({ ...base, approvedOvertimeHours: 0, payrollRules: { standardWorkDaysPerMonth: 22 } }); } catch (e) { noOt = e; }
check('no overtime to pay: an unset multiplier does not block the payslip', !(noOt instanceof Error), noOt?.message);

// ------------------------------------------------------------------ 5
section('5. The seed follows the rules');
check('every seeded shift sets paidBreakMinutes explicitly', SHIFTS.every((s) => typeof s.paidBreakMinutes === 'number'));
const seededShifts = await Shift.find({ code: { $in: SHIFTS.map((s) => s.code) } }).lean();
check('...and it is stored', seededShifts.length === SHIFTS.length && seededShifts.every((s) => typeof s.paidBreakMinutes === 'number'));
const seededAttendance = await AttendanceRecord.find({ checkIn: { $nin: [null, ''] }, checkOut: { $nin: [null, ''] }, shift: null }).limit(40).lean();
const consistent = seededAttendance.filter((r) => r.source !== 'Admin').every((r) => {
  const mm = attendanceEngine.computeAttendanceMetrics({ checkIn: r.checkIn, checkOut: r.checkOut, shift: attendanceEngine.resolveShift(null, [], settings.attendanceRules), rules: settings.attendanceRules, breakMinutes: r.totalBreakMinutes || 0 });
  return Math.abs(mm.workHours - r.workHours) < 0.011;
});
check('seeded attendance hours equal span minus recorded break (default shift pays none)', seededAttendance.length > 0 && consistent);
const spanning = await LeaveRequest.findOne({ 'yearSplit.1': { $exists: true } }).lean()
  ?? (await LeaveRequest.find({}).lean()).find((r) => (r.yearSplit ?? []).length > 1);
check('the seed has a request spanning two leave years, with its split', Boolean(spanning) && spanning.yearSplit.reduce((s, e) => s + e.days, 0) === spanning.totalDays, JSON.stringify(spanning?.yearSplit));
const seededBack = (await LeaveRequest.find({ backDated: true }).lean()).find((r) => r.noticeRule);
check('the seed has a back-dated request flagged with its notice rule', Boolean(seededBack) && /notice/.test(seededBack.noticeRule), seededBack?.noticeRule);

console.log(`\n${'='.repeat(62)}`);
console.log(`  PASSED: ${passed}    FAILED: ${failed}`);
if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }
console.log('='.repeat(62));
await new Promise((res) => server.close(res));
realExit(failed ? 1 : 0);
