/**
 * Attendance, leave and time — regressions from the QA pass.
 *
 * API-level checks run against the seeded in-memory store; the engine checks
 * call the pure functions with fixed dates so IST "today" cannot move them.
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
const { OvertimeRequest, Shift } = await import('../src/models/attendance.model.js');
const engine = await import('../src/engines/attendance.engine.js');
const { minutesSince } = await import('../src/modules/attendance/attendance.service.js');
const { todayKey, shiftDateKey, dayNameOf } = await import('../src/utils/dates.js');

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

const hrAdmin = await login('marcus.sterling@company.com');
const hrExec = await login('ethan.wright@company.com');
const sophia = await login('sophia.chen@company.com');
const lucas = await login('lucas.moreno@company.com');
const david = await login('david.kim@company.com');
const daveId = david.user.employeeId;

// ------------------------------------------------------------ Leave comments
section('A leave comment is scoped like reading the request');

const others = await LeaveRequest.find({ employee: { $ne: daveId } }).populate('employee', 'department').lean();
const engineering = (await Employee.findById(daveId).lean()).department;
const otherDept = others.find((r) => String(r.employee.department) !== String(engineering));
const sameDept = others.find((r) => String(r.employee.department) === String(engineering));
const own = await LeaveRequest.findOne({ employee: daveId }).lean();
check('Fixtures exist (non-vacuity)', Boolean(otherDept && own), `otherDept ${Boolean(otherDept)} own ${Boolean(own)}`);

const idor = await call('POST', `/leave/${otherDept._id}/comments`, david.accessToken, { comment: 'probe' });
check("An employee cannot comment on a colleague's request (403)", idor.status === 403, `got ${idor.status}`);
check('...and the response does not carry the request', !idor.body?.data?.reason, 'reason leaked');
const unchanged = await LeaveRequest.findById(otherDept._id).lean();
check('...and nothing was written', !(unchanged.comments || []).some((c) => c.comment === 'probe'));

const mine = await call('POST', `/leave/${own._id}/comments`, david.accessToken, { comment: 'my note' });
check('An employee can comment on their own request', mine.status === 200, `got ${mine.status}`);
check('...and the request is not cancelled by it', mine.body?.data?.status === own.status, `${own.status} -> ${mine.body?.data?.status}`);

if (sameDept) {
  const dm = await call('POST', `/leave/${sameDept._id}/comments`, sophia.accessToken, { comment: 'manager note' });
  check('A department approver can comment on a request in their department', dm.status === 200, `got ${dm.status}`);
}
const dmOther = await call('POST', `/leave/${otherDept._id}/comments`, sophia.accessToken, { comment: 'x' });
check("A department approver cannot comment on another department's request", dmOther.status === 403, `got ${dmOther.status}`);
const hr = await call('POST', `/leave/${otherDept._id}/comments`, hrAdmin.accessToken, { comment: 'hr note' });
check('HR can comment on any request', hr.status === 200, `got ${hr.status}`);

// ------------------------------------------------------- Attendance scoping
section('Attendance list scope comes from the shared resolver');

const tlList = await call('GET', '/attendance?limit=200', lucas.accessToken);
const tlDepts = new Set((tlList.body?.data || []).map((r) => r.departmentName));
const engineeringIds = new Set((await Employee.find({ department: engineering }).select('_id').lean()).map((e) => String(e._id)));
check('A team lead sees only their department', tlList.status === 200 && tlList.body.data.length > 0 && tlList.body.data.every((r) => engineeringIds.has(r.employeeId)), `${tlList.status} ${tlList.body?.data?.length} rows, depts ${[...tlDepts].join(',')}`);

const foreign = await Employee.findOne({ department: { $ne: engineering } }).lean();
const narrowed = await call('GET', `/attendance?employeeId=${foreign._id}`, lucas.accessToken);
check("...and asking for another department's employee returns nothing", narrowed.status === 200 && narrowed.body.data.length === 0, `${narrowed.status} ${narrowed.body?.data?.length}`);
const crossDept = await call('GET', `/attendance?departmentId=${foreign.department}`, lucas.accessToken);
check('...and asking for another department is refused', crossDept.status === 403, `got ${crossDept.status}`);

const lucasEmp = await Employee.findById(lucas.user.employeeId);
const dept = lucasEmp.department;
await Employee.updateOne({ _id: lucasEmp._id }, { $set: { department: null } });
const noDept = await call('GET', '/attendance?limit=200', lucas.accessToken);
check('A department-scoped caller with no department is refused, not shown everything', noDept.status === 403, `got ${noDept.status} with ${noDept.body?.data?.length} rows`);
await Employee.updateOne({ _id: lucasEmp._id }, { $set: { department: dept } });

const selfOnly = await call('GET', `/attendance?employeeId=${foreign._id}`, david.accessToken);
check('An employee asking for a colleague gets nothing', selfOnly.status === 200 && selfOnly.body.data.every((r) => r.employeeId === daveId), `${selfOnly.body?.data?.length}`);

// -------------------------------------------------------------- Overtime
section('Overtime claims: own rate cannot be set, own claim cannot be decided');

const past = shiftDateKey(todayKey(), -40);
const claim = await call('POST', '/attendance/overtime', david.accessToken, { date: past, hours: 2, reason: 'Release night support', rateMultiplier: 3 });
check('An employee can file an overtime claim', claim.status === 201, `got ${claim.status} ${claim.body?.message}`);
check('...but the rate they send is ignored for the configured one', claim.body?.data?.rateMultiplier !== 3, `stored ${claim.body?.data?.rateMultiplier}`);

const ownClaim = await call('POST', '/attendance/overtime', hrExec.accessToken, { date: past, hours: 1.5, reason: 'Payroll cut-off support' });
check('An HR executive files their own claim', ownClaim.status === 201, `got ${ownClaim.status}`);
const selfDecide = await call('PATCH', `/attendance/overtime/${ownClaim.body?.data?.id}/decision`, hrExec.accessToken, { status: 'Approved' });
check('...and cannot approve it themselves (403)', selfDecide.status === 403, `got ${selfDecide.status}`);
const stillPending = await OvertimeRequest.findById(ownClaim.body?.data?.id).lean();
check('...which leaves it Pending', stillPending?.status === 'Pending', stillPending?.status);
const otherDecide = await call('PATCH', `/attendance/overtime/${ownClaim.body?.data?.id}/decision`, hrAdmin.accessToken, { status: 'Approved', comment: 'ok' });
check('Another attendance manager can approve it', otherDecide.status === 200, `got ${otherDecide.status} ${otherDecide.body?.message}`);
const legacyPayload = await call('PATCH', `/attendance/overtime/${claim.body?.data?.id}/decision`, hrAdmin.accessToken, { action: 'Approve', comments: 'x' });
check('The old client payload ({action, comments}) is refused, not half-applied', legacyPayload.status === 422, `got ${legacyPayload.status}`);

const ownCorrection = await call('POST', '/attendance/corrections', hrExec.accessToken, { date: past, requestedCheckIn: '09:00', requestedCheckOut: '18:00', reason: 'Badge reader was down' });
check('An HR executive files their own correction', ownCorrection.status === 201, `got ${ownCorrection.status} ${ownCorrection.body?.message}`);
const selfCorr = await call('PATCH', `/attendance/corrections/${ownCorrection.body?.data?.id}/decision`, hrExec.accessToken, { status: 'Approved' });
check('...and cannot approve it themselves (403)', selfCorr.status === 403, `got ${selfCorr.status}`);
const dmDecide = await call('PATCH', `/attendance/corrections/${ownCorrection.body?.data?.id}/decision`, sophia.accessToken, { status: 'Approved' });
check('A department manager (no attendance.manage) cannot decide corrections', dmDecide.status === 403, `got ${dmDecide.status}`);

// ------------------------------------------------------- Input validation
section('Dates and times must exist');

const badDate = await call('POST', '/attendance', hrAdmin.accessToken, { employeeId: daveId, date: '2026-02-30', checkIn: '09:00' });
check('2026-02-30 is refused (422)', badDate.status === 422, `got ${badDate.status}`);
const leapBad = await call('POST', '/attendance/corrections', david.accessToken, { date: '2027-02-29', requestedCheckIn: '09:00', requestedCheckOut: '18:00', reason: 'Leap day probe' });
check('29 Feb in a common year is refused (422)', leapBad.status === 422, `got ${leapBad.status}`);
const badTime = await call('POST', '/attendance', hrAdmin.accessToken, { employeeId: daveId, date: past, checkIn: '13:30 PM' });
check('"13:30 PM" is refused (422)', badTime.status === 422, `got ${badTime.status}`);
const badTime2 = await call('POST', '/attendance', hrAdmin.accessToken, { employeeId: daveId, date: past, checkIn: '25:00' });
check('"25:00" is refused (422)', badTime2.status === 422, `got ${badTime2.status}`);
const future = await call('POST', '/attendance', hrAdmin.accessToken, { employeeId: daveId, date: shiftDateKey(todayKey(), 3), checkIn: '09:00', checkOut: '18:00' });
check('Clock times for a future day are refused (422)', future.status === 422, `got ${future.status}`);
const outOnly = await call('POST', '/attendance', hrAdmin.accessToken, { employeeId: daveId, date: past, checkOut: '18:00' });
check('A check-out without a check-in is refused (422)', outOnly.status === 422, `got ${outOnly.status}`);
const badToday = await call('GET', '/attendance/today?employeeId=nope', hrAdmin.accessToken);
check('A malformed employee id on /today is a 422, not a 500', badToday.status === 422, `got ${badToday.status}`);

// ------------------------------------------------------------------ Shifts
section('Shift edits are validated and set the roster');

const shifts = await Shift.find().lean();
const [a, b] = shifts;
check('Two seeded shifts exist (non-vacuity)', Boolean(a && b));
const badShift = await call('PUT', `/attendance/shifts/${a._id}`, hrAdmin.accessToken, { startTime: '25:00' });
check('An impossible start time is refused (422)', badShift.status === 422, `got ${badShift.status}`);
const zero = await call('PUT', `/attendance/shifts/${a._id}`, hrAdmin.accessToken, { startTime: '09:00', endTime: '09:00' });
check('A zero-length shift is refused (422)', zero.status === 422, `got ${zero.status}`);
const mover = String(b.assignedEmployees?.[0] ?? daveId);
const roster = await call('PUT', `/attendance/shifts/${a._id}`, hrAdmin.accessToken, { assignedEmployeeIds: [mover] });
check('Saving a roster replaces it', roster.status === 200 && JSON.stringify(roster.body.data.assignedEmployeeIds) === JSON.stringify([mover]), JSON.stringify(roster.body?.data?.assignedEmployeeIds));
const bAfter = await Shift.findById(b._id).lean();
check('...and moves the person off their previous shift', !(bAfter.assignedEmployees || []).some((id) => String(id) === mover));
const strayField = await call('PUT', `/attendance/shifts/${a._id}`, hrAdmin.accessToken, { name: 'Renamed shift', code: 'HACK' });
const aAfter = await Shift.findById(a._id).lean();
check('Unknown/immutable fields are stripped from a shift edit', strayField.status === 200 && aAfter.code !== 'HACK', `code ${aAfter.code}`);

// ------------------------------------------------------------- Engine rules
section('Monthly report and calendar count working days, not calendar days');

const rules = { weekendDays: ['Saturday', 'Sunday'], holidays: [{ date: '2026-11-04', name: 'Diwali' }] };
// November 2026: 1st is a Sunday. Leave Mon 9 – Sun 15 covers five working days.
const week = new Map(['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13'].map((d) => [d, 1]));
week.set('2026-11-20', 0.5);
const emp = { _id: 'e1', firstName: 'A', lastName: 'B', employeeCode: 'X', joinDate: '2020-01-01' };
const report = engine.buildMonthlyReport({ employee: emp, monthKey: '2026-11', records: [], rules, leaveCoverage: week, currentDayKey: '2026-11-30' });
check('Leave days are working days with half-days as 0.5', report.leaveDays === 5.5, `leaveDays ${report.leaveDays}`);
check('Working days exclude weekends and the holiday (20)', report.totalWorkingDays === 20, `${report.totalWorkingDays}`);
check('Absent = working days without attendance or leave (14.5)', report.absentDays === 14.5, `${report.absentDays}`);

const midMonth = engine.buildMonthlyReport({ employee: emp, monthKey: '2026-11', records: [], rules, leaveCoverage: new Map(), currentDayKey: '2026-11-10' });
check('In the current month only elapsed working days can be absent', midMonth.absentDays === 6 && midMonth.elapsedWorkingDays === 6, `absent ${midMonth.absentDays}, elapsed ${midMonth.elapsedWorkingDays}`);

const joiner = engine.buildMonthlyReport({ employee: { ...emp, joinDate: '2026-11-16' }, monthKey: '2026-11', records: [], rules, leaveCoverage: new Map(), currentDayKey: '2026-11-30' });
check('A mid-month joiner is not absent before joining', joiner.absentDays === 11, `absent ${joiner.absentDays}`);

const cal = engine.buildAttendanceCalendar({ monthKey: '2026-11', records: [], rules, leaveCoverage: week, employment: { joinDate: '2026-11-03' }, currentDayKey: '2026-11-25' });
const day = (d) => cal.calendarDays.find((x) => x.date === d)?.status;
check('A weekend inside a leave span is a weekend', day('2026-11-14') === 'Weekend', day('2026-11-14'));
check('Leave stat counts working days only (5.5)', cal.stats.leave === 5.5, `${cal.stats.leave}`);
check('Before joining is "Not Employed", not Absent', day('2026-11-02') === 'Not Employed', day('2026-11-02'));
check('Future days are "Not Logged"', day('2026-11-26') === 'Not Logged', day('2026-11-26'));
check('The holiday is a holiday', day('2026-11-04') === 'Holiday', day('2026-11-04'));

const leap = engine.buildAttendanceCalendar({ monthKey: '2028-02', records: [], rules, currentDayKey: '2028-03-01' });
check('Leap February has 29 days', leap.calendarDays.length === 29 && leap.calendarDays.at(-1).date === '2028-02-29', `${leap.calendarDays.length}`);
check('29 Feb 2028 is a Tuesday', dayNameOf('2028-02-29') === 'Tuesday', dayNameOf('2028-02-29'));
const dec = engine.buildMonthlyReport({ employee: emp, monthKey: '2026-12', records: [], rules: { weekendDays: ['Saturday', 'Sunday'] }, leaveCoverage: new Map(), currentDayKey: '2027-01-01' });
check('December 2026 has 23 working days (year end)', dec.totalWorkingDays === 23, `${dec.totalWorkingDays}`);

section('Breaks and night shifts');
check('A break from 11:50 PM to 12:10 AM is 20 minutes', minutesSince('11:50 PM', '12:10 AM') === 20, `${minutesSince('11:50 PM', '12:10 AM')}`);
check('A daytime break is plain subtraction', minutesSince('01:00 PM', '01:45 PM') === 45);
const night = { name: 'Night', startTime: '22:00', endTime: '06:00', flexibleMinutes: 15, breakDurationMinutes: 30 };
const m = engine.computeAttendanceMetrics({ checkIn: '10:05 PM', checkOut: '06:10 AM', shift: night, rules: { overtimeThresholdHours: 8 }, breakMinutes: 30 });
check('A night shift 22:05–06:10 works 7.58h after a recorded 30-minute break (none paid)', m.workHours === 7.58, `${m.workHours}`);
check('...and is not late inside grace', m.lateMinutes === 0, `${m.lateMinutes}`);
const lateNight = engine.computeAttendanceMetrics({ checkIn: '12:30 AM', checkOut: '06:00 AM', shift: night, rules: {} });
check('Clocking in at 00:30 on a 22:00 shift is 150 minutes late', lateNight.lateMinutes === 150, `${lateNight.lateMinutes}`);

section('Leave: delegate name and notification dates');
const delegate = await Employee.findOne({ department: engineering, _id: { $ne: daveId } }).lean();
let nextMonday = shiftDateKey(todayKey(), 45);
while (dayNameOf(nextMonday) !== 'Monday') nextMonday = shiftDateKey(nextMonday, 1);
const withDelegate = await call('POST', '/leave', david.accessToken, {
  leaveType: 'CL', startDate: nextMonday, endDate: nextMonday, reason: 'Delegate naming check', delegateEmployeeId: String(delegate._id),
});
check('A request with a delegate is accepted', withDelegate.status === 201, `${withDelegate.status} ${withDelegate.body?.message}`);
check('...and names the delegate', withDelegate.body?.data?.delegateEmployeeName === `${delegate.firstName} ${delegate.lastName}`, withDelegate.body?.data?.delegateEmployeeName);
const daveRecord = await Employee.findById(daveId).lean();
check('A request names the employee\'s assigned manager (who decides it)',
  withDelegate.body?.data?.employeeManagerId === (daveRecord.manager ? String(daveRecord.manager) : null),
  `${withDelegate.body?.data?.employeeManagerId} vs ${daveRecord.manager}`);
const notes = await call('GET', '/leave/notifications', david.accessToken);
const applied = (notes.body?.data || []).find((n) => n.leaveRequestId === withDelegate.body?.data?.id);
const display = nextMonday.split('-').reverse().join('/');
check('The notification gives dates as DD/MM/YYYY', Boolean(applied?.message?.includes(display)) && !applied?.message?.includes(nextMonday), applied?.message);

section('Loss of Pay needs no balance');
let lopDay = shiftDateKey(todayKey(), 60);
while (['Saturday', 'Sunday'].includes(dayNameOf(lopDay))) lopDay = shiftDateKey(lopDay, 1);
const lop = await call('POST', '/leave', david.accessToken, { leaveType: 'LOP', startDate: lopDay, endDate: lopDay, reason: 'Unpaid personal day' });
check('An unpaid, zero-quota type (LOP) can be applied for', lop.status === 201, `${lop.status} ${lop.body?.message}`);
const elOver = await call('POST', '/leave', david.accessToken, { leaveType: 'EL', startDate: shiftDateKey(lopDay, 7), endDate: shiftDateKey(lopDay, 7 + 60), reason: 'Far more than the quota' });
check('A paid type still refuses more days than its balance', elOver.status === 400 && /Insufficient/.test(elOver.body?.message ?? ''), `${elOver.status} ${elOver.body?.message}`);

const beforeJoining = await call('POST', '/leave', david.accessToken, {
  leaveType: 'SL', startDate: shiftDateKey(daveRecord.joinDate, -3), endDate: shiftDateKey(daveRecord.joinDate, -3), reason: 'Before joining probe',
});
check('Leave before the joining date is refused', beforeJoining.status === 400 && /joining date/.test(beforeJoining.body?.message ?? ''), `${beforeJoining.status} ${beforeJoining.body?.message}`);

section('Attendance rules in Settings');
const superAdmin = await login('eleanor.vance@company.com');
const { SystemSettings } = await import('../src/models/settings.model.js');
const stored = (await SystemSettings.findOne({ key: 'SYSTEM' }).lean()).attendanceRules;
const baseRules = { ...stored, holidays: (stored.holidays || []).map(({ id, name, date }) => ({ id, name, date })) };
delete baseRules._id;
const allWeek = await call('PUT', '/settings/attendanceRules', superAdmin.accessToken, {
  ...baseRules, weekendDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
});
check('A seven-day weekend is refused (422)', allWeek.status === 422, `got ${allWeek.status}`);
const badDay = await call('PUT', '/settings/attendanceRules', superAdmin.accessToken, { ...baseRules, weekendDays: ['Funday'] });
check('An unknown weekday name is refused (422)', badDay.status === 422, `got ${badDay.status}`);
const badHoliday = await call('PUT', '/settings/attendanceRules', superAdmin.accessToken, {
  ...baseRules, holidays: [...baseRules.holidays, { id: 'hol-x', name: 'Impossible', date: '2026-02-30' }],
});
check('A holiday on 30 February is refused (422)', badHoliday.status === 422, `got ${badHoliday.status}`);
const dupHoliday = await call('PUT', '/settings/attendanceRules', superAdmin.accessToken, {
  ...baseRules, holidays: [{ id: 'a', name: 'One', date: '2026-12-25' }, { id: 'b', name: 'Two', date: '2026-12-25' }],
});
check('Two holidays on one date are refused (422)', dupHoliday.status === 422, `got ${dupHoliday.status}`);
const okRules = await call('PUT', '/settings/attendanceRules', superAdmin.accessToken, baseRules);
check('The stored rules still save unchanged (non-vacuity)', okRules.status === 200, `got ${okRules.status} ${JSON.stringify(okRules.body?.errors ?? okRules.body?.message)}`);

section('Daily summary');
const saturday = (() => { let d = todayKey(); while (dayNameOf(d) !== 'Saturday') d = shiftDateKey(d, -1); return d; })();
const weekendSummary = await call('GET', `/attendance/summary?date=${saturday}`, hrAdmin.accessToken);
check('Nobody is absent on a weekend', weekendSummary.status === 200 && weekendSummary.body.data.absent === 0 && weekendSummary.body.data.isWorkingDay === false, JSON.stringify(weekendSummary.body?.data));
const badSummary = await call('GET', '/attendance/summary?date=2026-13-01', hrAdmin.accessToken);
check('An invalid summary date is a 422', badSummary.status === 422, `got ${badSummary.status}`);

console.log(`\n${'='.repeat(62)}`);
console.log(`  PASSED: ${passed}    FAILED: ${failed}`);
if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }
console.log('='.repeat(62));
await new Promise((r) => server.close(r));
realExit(failed ? 1 : 0);
