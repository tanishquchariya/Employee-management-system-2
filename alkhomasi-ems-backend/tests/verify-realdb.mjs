/**
 * The app against real infrastructure: MongoDB (a replica set, MONGODB_URI)
 * and Redis (REDIS_URL). Part of `npm run test:db`; without MONGODB_URI it
 * prints SKIP and exits 0, and without REDIS_URL the Redis and worker
 * sections are skipped (and say so).
 *
 * Seeds `ems_it_realdb` through the fresh-install path, boots `createApp()`,
 * signs in as the seeded personas over HTTP and checks VALUES, not shapes:
 * every aggregation-backed figure is recomputed here from raw documents with
 * plain JavaScript and compared. Then the transactional flows, real
 * concurrency against the unique indexes, Redis shared across app instances
 * (a second instance runs in a child process), and the BullMQ report worker.
 *
 * Statutory, F&F and GST config blocks are confirmed IN MEMORY in this
 * process only; the shipped config files stay unconfirmed.
 */
import { spawn, spawnSync } from 'child_process';
import net from 'net';
import { useRealDatabase, clearRedisPrefix } from './helpers/realdb.mjs';

const URI = useRealDatabase('realdb');
if (!URI) {
  console.log('SKIP  verify-realdb: MONGODB_URI is not set (needs a MongoDB replica set and Redis).');
  process.exit(0);
}
const REDIS_URL = (process.env.REDIS_URL ?? '').trim();
const CHILD = process.env.VERIFY_REALDB_CHILD === '1';

/* ── Child mode: a second API instance on the same database and Redis ── */
if (CHILD) {
  const { connectDatabase } = await import('../src/config/database.js');
  const { createApp } = await import('../src/app.js');
  const { runAuditSelfCheck } = await import('../src/modules/audit/selfCheck.js');
  await connectDatabase();
  await runAuditSelfCheck();
  const server = createApp().listen(0, '127.0.0.1', () => {
    process.stdout.write(`PORT ${server.address().port}\n`);
  });
  process.on('SIGTERM', () => process.exit(0));
} else {
  await main();
}

async function main() {
  const { STATUTORY_BLOCKS } = await import('../src/config/statutory.india.fy2026-27.js');
  for (const block of Object.values(STATUTORY_BLOCKS)) block.confirmed = true;
  const FNF = await import('../src/config/fnf.india.js');
  Object.assign(FNF.FNF_GRATUITY, { confirmed: true, partYearRounding: 'MONTHS_ABOVE', partYearMonthsThreshold: 6, wagesComponents: ['BASIC'], ceiling: 2000000 });
  FNF.FNF_LEAVE_ENCASHMENT.confirmed = true;
  FNF.FNF_NOTICE_RECOVERY.confirmed = true;
  Object.assign(FNF.FNF_TAX_EXEMPTIONS, { confirmed: true, gratuityExemptionCap: 500000, leaveEncashmentExemptionCap: 2500000 });
  const { DEFAULT_SETTINGS } = await import('../src/modules/settings/settings.defaults.js');

  const mongoose = (await import('mongoose')).default;
  const { env } = await import('../src/config/env.js');
  const { connectDatabase, disconnectDatabase } = await import('../src/config/database.js');
  const { createApp } = await import('../src/app.js');
  const mail = await import('../src/services/mail.service.js');
  const dates = await import('../src/utils/dates.js');
  const { LEAVE_GRANTED_STATUSES } = await import('../src/models/leave.model.js');
  const { Employee, SalaryStructure } = await import('../src/models/index.js');
  const { closeRedis } = await import('../src/services/redis.service.js');
  const { invalidateSettingsCache } = await import('../src/modules/settings/settings.service.js');

  /*
   * `npm run db:reset` (drop, db:setup with its index and invariant checks,
   * demo data) in a child with the shipped config; then the demo loader again
   * here, where statutory is signed off, so it adds payslips.
   */
  const fresh = spawnSync(process.execPath, ['src/seed/seed.js', '--reset'], { env: { ...process.env, NODE_ENV: 'test' }, encoding: 'utf8', timeout: 300_000 });
  if (fresh.status !== 0) {
    console.log(`FAIL  db:reset on the replica set\n${`${fresh.stdout}${fresh.stderr}`.split('\n').slice(-20).join('\n')}`);
    process.exit(1);
  }
  await connectDatabase();
  const col = (name) => mongoose.connection.db.collection(name);
  await col('systemsettings').updateOne({ key: 'SYSTEM' }, { $set: { 'payrollRules.pfContributionBasis': 'CEILING' } });
  const { loadDemoData, PEOPLE } = await import('../src/seed/seed.js');
  await loadDemoData();

  const sent = [];
  mail.setMailTransport({ async send(message) { sent.push(message); return { messageId: `fake-${sent.length}` }; } });
  env.mail.from = 'noreply@alkhomasi.example';
  env.mail.host = 'smtp.example.test';

  let redisAdmin = null;
  if (REDIS_URL) {
    const Redis = (await import('ioredis')).default;
    redisAdmin = new Redis(REDIS_URL, { maxRetriesPerRequest: 2 });
    await clearRedisPrefix(redisAdmin);
  }

  let passed = 0;
  let failed = 0;
  let skipped = 0;
  const failures = [];
  const check = (name, ok, detail = '') => {
    if (ok === true) { passed += 1; console.log(`  PASS  ${name}`); return; }
    failed += 1;
    const why = typeof ok === 'string' ? ok : detail;
    failures.push(`${name} — ${why}`);
    console.log(`  FAIL  ${name}\n        ${why}`);
  };
  const skip = (name, why) => { skipped += 1; console.log(`  SKIP  ${name} (${why})`); };
  const section = (t) => console.log(`\n=== ${t} ===`);
  const near = (a, b, tol = 0.011) => Math.abs(Number(a) - Number(b)) < tol;
  const r2 = (v) => Math.round(v * 100) / 100;
  const sortJson = (rows, key) => JSON.stringify([...rows].sort((a, b) => String(a[key]).localeCompare(String(b[key]))));
  const show = (v) => JSON.stringify(v)?.slice(0, 600);

  const appA = createApp();
  const serverA = appA.listen(0, '127.0.0.1');
  await new Promise((r) => serverA.once('listening', r));
  const portA = serverA.address().port;

  async function callAt(port, method, path, token, body) {
    const res = await fetch(`http://127.0.0.1:${port}${path.startsWith('/health') ? '' : '/api/v1'}${path}`, {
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
    return { status: res.status, body: parsed, headers: res.headers };
  }
  const call = (method, path, token, body) => callAt(portA, method, path, token, body);
  const login = async (email) => (await call('POST', '/auth/login', null, { email, password: 'Password@123' })).body?.data?.accessToken;

  const SUPER = await login('eleanor.vance@company.com');
  const HR = await login('marcus.sterling@company.com');
  const HREXEC = await login('ethan.wright@company.com');
  const MGR = await login('sophia.chen@company.com');
  const PAY = await login('rachel.green@company.com');
  const EMP = await login('david.kim@company.com');
  check('every persona signs in against the real database', [SUPER, HR, HREXEC, MGR, PAY, EMP].every(Boolean));

  /* ── Raw reference data ─────────────────────────────────────────────── */
  const today = dates.todayKey();
  const month = dates.currentMonthKey();
  const departments = await col('departments').find({}).toArray();
  const deptName = new Map(departments.map((d) => [String(d._id), d.name]));
  const engineering = departments.find((d) => d.name === 'Engineering');
  const allEmployees = () => col('employees').find({}).toArray();
  const current = (rows) => rows.filter((e) => e.status !== 'Separated');
  const countBy = (rows, keyOf) => rows.reduce((m, r) => { const k = keyOf(r); m[k] = (m[k] ?? 0) + 1; return m; }, {});
  const personaEmployee = async (email) => col('employees').findOne({ email });
  const david = await personaEmployee('david.kim@company.com');

  // Today's attendance: David clocks in over HTTP; three colleagues get Late, Remote and On Leave rows.
  const clock = await call('POST', '/attendance/clock-in', EMP, {});
  check('David clocks in', clock.status === 201 || clock.status === 200, `${clock.status} ${show(clock.body?.message)}`);
  const personaEmails = new Set(PEOPLE.map((p) => p.email));
  const others = (await allEmployees()).filter((e) => e.status === 'Active' && !personaEmails.has(e.email)).slice(0, 3);
  for (const [i, status] of ['Late', 'Remote', 'On Leave'].entries()) {
    await col('attendancerecords').insertOne({
      employee: others[i]._id, date: today, status, checkIn: '', checkOut: '', workHours: 0, overtimeHours: 0,
      createdAt: new Date(), updatedAt: new Date(),
    });
  }

  /* ══ Dashboard ═════════════════════════════════════════════════════════ */
  section('Dashboard blocks (values)');
  let r = await call('GET', '/dashboard', SUPER);
  const dash = r.body?.data ?? {};
  check('Super Admin dashboard returns 200', r.status === 200, `${r.status}`);
  const emps = await allEmployees();
  check('headcount = employees not Separated', dash.organisation?.headcount === current(emps).length,
    `${dash.organisation?.headcount} vs ${current(emps).length}`);
  check('status breakdown matches every stored status',
    JSON.stringify(Object.entries(dash.organisation?.statusBreakdown ?? {}).sort()) === JSON.stringify(Object.entries(countBy(emps, (e) => e.status)).sort()),
    `${show(dash.organisation?.statusBreakdown)} vs ${show(countBy(emps, (e) => e.status))}`);
  const expectByDept = countBy(current(emps), (e) => deptName.get(String(e.department)) ?? 'Unassigned');
  check('headcount by department ($lookup) matches',
    sortJson(dash.organisation?.headcountByDepartment ?? [], 'department')
      === sortJson(Object.entries(expectByDept).map(([department, count]) => ({ count, department })), 'department'),
    `${show(dash.organisation?.headcountByDepartment)} vs ${show(expectByDept)}`);
  check('department analytics counts per active department',
    (dash.departmentAnalytics ?? []).length === departments.filter((d) => d.status === 'Active').length
    && (dash.departmentAnalytics ?? []).every((d) => d.count === current(emps).filter((e) => String(e.department) === d.id).length),
    show(dash.departmentAnalytics));

  // Leave mix per scope.
  const settingsRow = await col('systemsettings').findOne({ key: 'SYSTEM' });
  const leaveTypes = settingsRow.leaveRules.leaveTypes;
  const leaves = await col('leaverequests').find({}).toArray();
  const leaveMix = (rows) => leaveTypes.map((t) => ({
    name: t.name,
    value: rows.filter((l) => LEAVE_GRANTED_STATUSES.includes(l.status) && l.leaveType === t.code).reduce((s, l) => s + (l.totalDays ?? 0), 0),
  })).filter((x) => x.value > 0);
  const strip = (rows) => JSON.stringify((rows ?? []).map(({ name, value }) => ({ name, value })));
  check('leave mix (org scope) = granted days per type', strip(dash.leaveStats) === JSON.stringify(leaveMix(leaves)) && leaveMix(leaves).length > 0,
    `${strip(dash.leaveStats)} vs ${JSON.stringify(leaveMix(leaves))}`);
  const engIds = new Set(emps.filter((e) => String(e.department) === String(engineering._id)).map((e) => String(e._id)));
  r = await call('GET', '/dashboard', MGR);
  const mgrDash = r.body?.data ?? {};
  const engMix = leaveMix(leaves.filter((l) => engIds.has(String(l.employee))));
  check('leave mix (department scope) counts only the department', strip(mgrDash.leaveStats) === JSON.stringify(engMix)
    && JSON.stringify(engMix) !== JSON.stringify(leaveMix(leaves)), `${strip(mgrDash.leaveStats)} vs ${JSON.stringify(engMix)}`);

  // Attendance today and the 7-day trend.
  const att = await col('attendancerecords').find({}).toArray();
  const todayRows = att.filter((a) => a.date === today);
  const summaryFor = (employees, rows) => {
    const c = countBy(rows, (a) => a.status);
    const logged = (c.Present ?? 0) + (c.Late ?? 0) + (c.Remote ?? 0) + (c['Half Day'] ?? 0);
    return { totalEmployees: employees.length, present: c.Present ?? 0, late: c.Late ?? 0, remote: c.Remote ?? 0, onLeave: c['On Leave'] ?? 0,
      absent: Math.max(0, employees.length - logged - (c['On Leave'] ?? 0)) };
  };
  const pick = (o) => o && ({ totalEmployees: o.totalEmployees, present: o.present, late: o.late, remote: o.remote, onLeave: o.onLeave, absent: o.absent });
  check('attendance today (org) matches the raw rows', JSON.stringify(pick(dash.attendanceToday)) === JSON.stringify(summaryFor(current(emps), todayRows))
    && todayRows.length >= 4, `${show(pick(dash.attendanceToday))} vs ${show(summaryFor(current(emps), todayRows))}`);
  check('attendance today (department scope) counts only the department',
    JSON.stringify(pick(mgrDash.attendanceToday)) === JSON.stringify(summaryFor(
      current(emps).filter((e) => String(e.department) === String(engineering._id)),
      todayRows.filter((a) => engIds.has(String(a.employee))),
    )), show(pick(mgrDash.attendanceToday)));
  const trendDays = Array.from({ length: 7 }, (_, i) => dates.shiftDateKey(today, i - 6));
  const expectTrend = trendDays.map((day) => {
    const rows = att.filter((a) => a.date === day);
    return { date: day, present: rows.filter((a) => ['Present', 'Late', 'Half Day'].includes(a.status)).length,
      remote: rows.filter((a) => a.status === 'Remote').length, leave: rows.filter((a) => a.status === 'On Leave').length,
      absent: rows.filter((a) => a.status === 'Absent').length };
  });
  check('attendance trend: 7 app-zone days, Remote counted as remote', JSON.stringify((dash.attendanceTrend ?? []).map(({ date, present, remote, leave, absent }) => ({ date, present, remote, leave, absent })))
    === JSON.stringify(expectTrend), `${show(dash.attendanceTrend)} vs ${show(expectTrend)}`);

  // Celebrations.
  const thisYear = Number(today.slice(0, 4));
  const daysAway = (stored) => {
    if (!stored) return null;
    const md = String(stored).slice(5);
    let next = `${thisYear}-${md}`;
    if (!dates.isValidDateKey(next)) next = `${thisYear + 1}-${md}`;
    if (next < today) { next = `${thisYear + 1}-${md}`; if (!dates.isValidDateKey(next)) return null; }
    const d = dates.daysBetweenInclusive(today, next) - 1;
    return d <= 30 ? d : null;
  };
  const eligible = [];
  for (const e of current(emps)) {
    const b = daysAway(e.dateOfBirth);
    if (b !== null) eligible.push({ id: `bday-${e._id}`, daysAway: b });
    const a = daysAway(e.joinDate);
    if (a !== null && e.joinDate && thisYear - Number(e.joinDate.slice(0, 4)) > 0) eligible.push({ id: `anniv-${e._id}`, daysAway: a });
  }
  const got = dash.celebrations ?? [];
  const byId = new Map(eligible.map((x) => [x.id, x.daysAway]));
  const maxShown = Math.max(-1, ...got.map((c) => c.daysAway));
  check('celebrations: every entry is due within 30 days with the right distance', got.length === Math.min(6, eligible.length)
    && got.every((c) => byId.get(c.id) === c.daysAway)
    && eligible.filter((x) => x.daysAway < maxShown).every((x) => got.some((c) => c.id === x.id)),
  `${show(got.map((c) => [c.id, c.daysAway]))} vs ${eligible.length} eligible`);

  // Payroll and performance blocks.
  const payslips = await col('payrollrecords').find({}).toArray();
  const cycleRows = payslips.filter((p) => p.cycleKey === month);
  check('payroll block: this cycle\'s count and totals', dash.payroll?.payslipCount === cycleRows.length && cycleRows.length > 0
    && near(dash.payroll.totalNet, r2(cycleRows.reduce((s, p) => s + p.netSalary, 0)))
    && near(dash.payroll.totalGross, r2(cycleRows.reduce((s, p) => s + p.grossSalary, 0)))
    && dash.payroll.paidCount === cycleRows.filter((p) => p.status === 'Paid').length, show(dash.payroll));
  const reviews = await col('performancereviews').find({}).toArray();
  const rated = reviews.filter((x) => x.rating > 0);
  check('performance block: average of rated reviews', near(dash.performance?.averageRating, r2(rated.reduce((s, x) => s + x.rating, 0) / rated.length))
    && dash.performance?.reviewCount === rated.length, show(dash.performance));

  /* ══ Payroll analytics ════════════════════════════════════════════════ */
  section('Payroll analytics (values)');
  r = await call('GET', '/payroll/analytics', PAY);
  const pa = r.body?.data ?? {};
  const cycles = [...new Set(payslips.map((p) => p.cycleKey))].sort().reverse().slice(0, 12);
  const expectMonthly = [...cycles].reverse().map((c) => {
    const rows = payslips.filter((p) => p.cycleKey === c);
    return { cycle: c, gross: r2(rows.reduce((s, p) => s + p.grossSalary, 0)), net: r2(rows.reduce((s, p) => s + p.netSalary, 0)),
      taxes: r2(rows.reduce((s, p) => s + (p.deductions?.tax ?? 0), 0)) };
  });
  check('monthly expenses per cycle (gross, net, tax)', cycles.length >= 3 && JSON.stringify(pa.monthlyExpenses) === JSON.stringify(expectMonthly),
    `${show(pa.monthlyExpenses)} vs ${show(expectMonthly)}`);
  const empById = new Map(emps.map((e) => [String(e._id), e]));
  const recent = payslips.filter((p) => cycles.includes(p.cycleKey));
  const deptGroups = new Map();
  for (const p of recent) {
    const e = empById.get(String(p.employee));
    if (!e) continue;
    const name = deptName.get(String(e.department)) ?? 'Unassigned';
    if (!deptGroups.has(name)) deptGroups.set(name, { total: 0, n: 0, people: new Set() });
    const g = deptGroups.get(name);
    g.total += p.netSalary; g.n += 1; g.people.add(String(e._id));
  }
  check('department breakdown (two $lookups) per department',
    (pa.departmentBreakdown ?? []).length === deptGroups.size
    && (pa.departmentBreakdown ?? []).every((d) => {
      const g = deptGroups.get(d.department);
      return g && near(d.totalPayroll, r2(g.total)) && d.employeeCount === g.people.size && near(d.avgSalary, r2(g.total / g.n));
    }), show(pa.departmentBreakdown));
  const base = recent.reduce((s, p) => s + (p.baseSalary ?? 0), 0);
  check('component distribution sums the recent cycles',
    (pa.componentDistribution ?? []).find((c) => c.name === 'Base Salary')?.value === Math.round(base)
    && (pa.componentDistribution ?? []).find((c) => c.name === 'Provident Fund')?.value === Math.round(recent.reduce((s, p) => s + (p.deductions?.providentFund ?? 0), 0)),
    show(pa.componentDistribution));

  /* ══ Reports bundle ═══════════════════════════════════════════════════ */
  section('Reports bundle (values)');
  // A planted Remote day, to show "present" in the daily trend means at work.
  r = await call('GET', `/reports/data?month=${month}`, SUPER);
  const bundle = r.body?.data ?? {};
  check('bundle returns every section for Super Admin', r.status === 200
    && ['workforce', 'attendance', 'leave', 'payroll', 'performance'].every((s) => bundle.sections?.includes(s)), show(bundle.sections));
  const cur = current(emps);
  check('workforce: headcount, by type, by status, joins by year, on probation',
    bundle.workforce?.headcount === cur.length
    && sortJson(bundle.workforce.byEmploymentType, 'employmentType') === sortJson(Object.entries(countBy(cur, (e) => e.employmentType)).map(([employmentType, count]) => ({ count, employmentType })), 'employmentType')
    && sortJson(bundle.workforce.byStatus, 'status') === sortJson(Object.entries(countBy(emps, (e) => e.status)).map(([status, count]) => ({ count, status })), 'status')
    && JSON.stringify(bundle.workforce.joinsByYear) === JSON.stringify(Object.entries(countBy(cur, (e) => String(e.joinDate).slice(0, 4))).sort().map(([year, count]) => ({ count, year })))
    && bundle.workforce.onProbation === cur.filter((e) => e.isProbation === true).length,
  show(bundle.workforce));
  const monthAtt = att.filter((a) => String(a.date).startsWith(month));
  const expectAttStatus = Object.entries(countBy(monthAtt, (a) => a.status)).map(([status, count]) => ({
    count, overtimeHours: r2(monthAtt.filter((a) => a.status === status).reduce((s, a) => s + (a.overtimeHours ?? 0), 0)), status,
    totalHours: r2(monthAtt.filter((a) => a.status === status).reduce((s, a) => s + (a.workHours ?? 0), 0)),
  }));
  check('attendance by status for the month (count and hours)', sortJson((bundle.attendance?.byStatus ?? []).map((x) => ({ count: x.count, overtimeHours: x.overtimeHours, status: x.status, totalHours: x.totalHours })), 'status')
    === sortJson(expectAttStatus, 'status'), `${show(bundle.attendance?.byStatus)} vs ${show(expectAttStatus)}`);
  const expectDaily = [...new Set(monthAtt.map((a) => a.date))].sort().map((date) => {
    const rows = monthAtt.filter((a) => a.date === date);
    return { date, hours: r2(rows.reduce((s, a) => s + (a.workHours ?? 0), 0)), present: rows.filter((a) => ['Present', 'Late', 'Half Day', 'Remote'].includes(a.status)).length };
  });
  check('daily trend: "present" counts people at work, not every record',
    JSON.stringify((bundle.attendance?.dailyTrend ?? []).map(({ date, hours, present }) => ({ date, hours, present }))) === JSON.stringify(expectDaily),
    `${show(bundle.attendance?.dailyTrend)} vs ${show(expectDaily)}`);
  const leaveKey = (x) => `${x.leaveType}|${x.status}`;
  const expectLeave = Object.values(leaves.reduce((m, l) => {
    const k = leaveKey(l);
    m[k] ??= { leaveType: l.leaveType, status: l.status, count: 0, days: 0 };
    m[k].count += 1; m[k].days += l.totalDays ?? 0;
    return m;
  }, {}));
  check('leave breakdown by type and status', JSON.stringify((bundle.leave?.breakdown ?? []).map((x) => [leaveKey(x), x.count, x.days]).sort())
    === JSON.stringify(expectLeave.map((x) => [leaveKey(x), x.count, x.days]).sort()), show(bundle.leave?.breakdown));
  check('payroll by cycle', JSON.stringify((bundle.payroll?.byCycle ?? []).map((x) => [x.cycle, x.count, x.gross, x.net]))
    === JSON.stringify(cycles.map((c) => { const rows = payslips.filter((p) => p.cycleKey === c); return [c, rows.length, r2(rows.reduce((s, p) => s + p.grossSalary, 0)), r2(rows.reduce((s, p) => s + p.netSalary, 0))]; })),
  show(bundle.payroll?.byCycle));
  r = await call('GET', `/reports/data?month=${month}`, MGR);
  const mgrBundle = r.body?.data ?? {};
  check('department-scoped bundle: workforce and attendance cover only the department',
    mgrBundle.workforce?.headcount === cur.filter((e) => String(e.department) === String(engineering._id)).length
    && (mgrBundle.attendance?.byStatus ?? []).reduce((s, x) => s + x.count, 0) === monthAtt.filter((a) => engIds.has(String(a.employee))).length,
  `${mgrBundle.workforce?.headcount} ${show(mgrBundle.attendance?.byStatus)}`);

  /* ══ Performance analytics ════════════════════════════════════════════ */
  section('Performance analytics (values)');
  // A review that is scheduled but not rated yet (rating 0) must not drag averages.
  const reviewed = new Set(reviews.map((x) => String(x.employee)));
  const unreviewed = cur.find((e) => !reviewed.has(String(e._id)));
  await col('performancereviews').insertOne({ ...reviews[0], _id: new mongoose.Types.ObjectId(), employee: unreviewed._id, rating: 0, status: 'Scheduled' });
  const allReviews = await col('performancereviews').find({}).toArray();
  r = await call('GET', '/performance/analytics', SUPER);
  const perf = r.body?.data ?? {};
  const byCycle = countBy(allReviews, (x) => x.cycleName);
  check('rating trend: average of rated reviews, completion over all', (perf.ratingTrends ?? []).length === Object.keys(byCycle).length
    && (perf.ratingTrends ?? []).every((t) => {
      const rows = allReviews.filter((x) => x.cycleName === t.cycle);
      const ratedRows = rows.filter((x) => x.rating > 0);
      return near(t.avgRating, r2(ratedRows.reduce((s, x) => s + x.rating, 0) / ratedRows.length))
        && near(t.completionRate, Math.round((rows.filter((x) => x.status === 'Completed').length / rows.length) * 1000) / 10, 0.051);
    }), show(perf.ratingTrends));
  check('department ratings (two $lookups) average rated reviews', (perf.departmentRatings ?? []).every((d) => {
    const rows = allReviews.filter((x) => (deptName.get(String(empById.get(String(x.employee))?.department)) ?? 'Unassigned') === d.department);
    const ratedRows = rows.filter((x) => x.rating > 0);
    return rows.length === d.count && near(d.avgRating, r2(ratedRows.reduce((s, x) => s + x.rating, 0) / ratedRows.length));
  }) && (perf.departmentRatings ?? []).length > 0, show(perf.departmentRatings));
  const bucketOf = (v) => (v < 2 ? 0 : v < 3 ? 2 : v < 4 ? 3 : v < 4.5 ? 4 : 4.5);
  const buckets = countBy(allReviews.filter((x) => x.rating > 0), (x) => bucketOf(x.rating));
  check('rating distribution ($bucket)', (perf.ratingDistribution ?? []).reduce((s, b) => s + b.count, 0) === allReviews.filter((x) => x.rating > 0).length
    && Object.values(buckets).sort().join() === (perf.ratingDistribution ?? []).map((b) => b.count).sort().join(), show(perf.ratingDistribution));
  r = await call('GET', `/reports/data?month=${month}`, SUPER);
  check('reports performance section also averages rated reviews only', (r.body?.data?.performance?.byCycle ?? []).every((c) => {
    const ratedRows = allReviews.filter((x) => x.cycleName === c.cycle && x.rating > 0);
    return near(c.avgRating, r2(ratedRows.reduce((s, x) => s + x.rating, 0) / ratedRows.length));
  }), show(r.body?.data?.performance));

  // Department Manager: own department only (product decision; no performance.view).
  const engReviews = allReviews.filter((x) => engIds.has(String(x.employee)));
  r = await call('GET', '/performance/analytics', MGR);
  const mgrPerf = r.body?.data ?? {};
  check('Department Manager analytics: only their department, from its reviews alone',
    r.status === 200 && (mgrPerf.departmentRatings ?? []).length === 1
    && mgrPerf.departmentRatings[0].department === deptName.get(String(engineering._id))
    && mgrPerf.departmentRatings[0].count === engReviews.length
    && (mgrPerf.ratingDistribution ?? []).reduce((s, b) => s + b.count, 0) === engReviews.filter((x) => x.rating > 0).length,
  show(mgrPerf.departmentRatings));
  r = await call('GET', `/reports/data?month=${month}`, MGR);
  const mgrByCycle = r.body?.data?.performance?.byCycle ?? [];
  check('Department Manager report performance section counts only their department\'s reviews',
    (r.body?.data?.sections ?? []).includes('performance')
    && mgrByCycle.reduce((s, c) => s + c.count, 0) === engReviews.length
    && mgrByCycle.every((c) => {
      const ratedRows = engReviews.filter((x) => x.cycleName === c.cycle && x.rating > 0);
      return ratedRows.length ? near(c.avgRating, r2(ratedRows.reduce((s, x) => s + x.rating, 0) / ratedRows.length)) : c.avgRating == null;
    }), show(mgrByCycle));

  /* ══ Department analytics ═════════════════════════════════════════════ */
  section('Department analytics (values)');
  r = await call('GET', `/departments/${engineering._id}/analytics`, SUPER);
  const da = r.body?.data ?? {};
  const engCur = cur.filter((e) => String(e.department) === String(engineering._id));
  check('employee count, total and average salary', da.employeeCount === engCur.length
    && da.totalSalary === Math.round(engCur.reduce((s, e) => s + (e.baseSalary ?? 0), 0))
    && da.avgSalary === Math.round(engCur.reduce((s, e) => s + (e.baseSalary ?? 0), 0) / engCur.length), show({ ...da, department: undefined }));
  check('headcount by designation', sortJson(da.headcountByDesignation ?? [], 'designation')
    === sortJson(Object.entries(countBy(engCur, (e) => e.designation)).map(([designation, count]) => ({ count, designation })), 'designation'),
  show(da.headcountByDesignation));

  /* ══ Audit statistics ═════════════════════════════════════════════════ */
  section('Audit statistics (values)');
  const firstDay = dates.shiftDateKey(today, -6);
  const probe = (createdAt, extra = {}) => ({
    action: 'probe.event', module: 'RealDbProbe', entityType: 'Probe', description: 'Planted by verify-realdb.',
    actorName: 'Probe', actor: null, severity: 'info', status: 'Success', createdAt, updatedAt: createdAt, ...extra,
  });
  const planted = [
    probe(dates.appZoneInstant(firstDay, '00:10')), // before 05:30 IST: the UTC window started after it
    probe(dates.appZoneInstant(firstDay, '12:00'), { severity: 'critical' }),
    probe(dates.appZoneInstant(dates.shiftDateKey(today, -3), '09:00'), { status: 'Failure', severity: 'warning' }),
    probe(new Date(), { actor: david._id }),
  ];
  await col('auditlogs').insertMany(planted);
  r = await call('GET', '/audit-logs/stats?module=RealDbProbe&days=7', SUPER);
  const st = r.body?.data ?? {};
  check('cards: total, failures, critical, distinct actors', st.cards?.total === 4 && st.cards.failures === 1 && st.cards.critical === 1
    && st.cards.distinctActors === 1, show(st.cards));
  const perDay = Object.fromEntries((st.charts?.activityOverTime ?? []).map((d) => [d.day, d.count]));
  check('activity series: app-zone days, every planted row in its day', (st.charts?.activityOverTime ?? []).length === 7
    && perDay[firstDay] === 2 && perDay[dates.shiftDateKey(today, -3)] === 1 && perDay[today] === 1
    && Object.values(perDay).reduce((s, n) => s + n, 0) === 4, show(st.charts?.activityOverTime));
  check('critical series', (st.charts?.criticalOverTime ?? []).find((d) => d.day === firstDay)?.count === 1, show(st.charts?.criticalOverTime));

  /* ══ Notification stats ═══════════════════════════════════════════════ */
  section('Notification stats (values)');
  const davidUser = await col('users').findOne({ email: 'david.kim@company.com' });
  r = await call('POST', '/notifications', SUPER, { title: 'Personal note', message: 'Only for David.', category: 'announcement', recipientId: String(davidUser._id) });
  check('a personal notification is created', r.status === 201, `${r.status} ${show(r.body?.message ?? r.body?.errors)}`);
  r = await call('GET', '/notifications/stats', EMP);
  const ns = r.body?.data ?? {};
  check('by-category counts include personal notifications (sum = total)', ns.total > 0
    && Object.values(ns.byCategory ?? {}).reduce((s, n) => s + n, 0) === ns.total, show(ns));

  /* ══ Transactions ═════════════════════════════════════════════════════ */
  section('Transactions');
  // Department delete with transfer.
  r = await call('POST', '/departments', SUPER, { name: 'Temporary Ops', code: 'TMPOPS' });
  const tempDept = r.body?.data;
  check('a department is created', r.status === 201 && Boolean(tempDept?.id), `${r.status} ${show(r.body)}`);
  r = await call('POST', '/employees/bulk-import', HR, { employees: [1, 2].map((i) => ({
    firstName: 'Temp', lastName: `Staff${i}`, email: `temp.staff${i}@company.com`, departmentId: tempDept.id,
    designation: 'Sales Representative', employmentType: 'Full-Time', joinDate: '2026-01-05', baseSalary: 420000,
  })) });
  check('bulk import into it', r.status === 201 && r.body?.data?.importedCount === 2, `${r.status} ${show(r.body?.message ?? r.body?.errors)}`);
  const operations = departments.find((d) => d.name === 'Operations');
  const opsBefore = await col('employees').countDocuments({ department: operations._id });
  r = await call('DELETE', `/departments/${tempDept.id}?transferToDepartmentId=${new mongoose.Types.ObjectId()}`, SUPER);
  check('delete with a missing target is refused and moves nobody', r.status === 400
    && (await col('employees').countDocuments({ department: new mongoose.Types.ObjectId(tempDept.id) })) === 2, `${r.status}`);
  r = await call('DELETE', `/departments/${tempDept.id}?transferToDepartmentId=${operations._id}`, SUPER);
  check('delete with transfer commits (employees moved, department gone)', r.status === 200 && r.body?.data?.reassignedCount === 2
    && (await col('employees').countDocuments({ department: operations._id })) === opsBefore + 2
    && !(await col('departments').findOne({ _id: new mongoose.Types.ObjectId(tempDept.id) })), `${r.status} ${show(r.body?.data)}`);
  check('the target department\'s stored headcount is recomputed',
    (await col('departments').findOne({ _id: operations._id })).employeeCount
      === (await col('employees').countDocuments({ department: operations._id, status: { $ne: 'Separated' } })));

  // Trainee conversion, raced.
  const trainee = await col('trainees').findOne({ convertedEmployee: { $in: [null, undefined] } });
  const counterBefore = (await col('counters').findOne({ prefix: 'EMP' }))?.seq;
  const convertBody = { designation: 'Software Engineer', departmentId: String(engineering._id), joinDate: today, employmentType: 'Full-Time', baseSalary: 450000, pan: 'ABCDE1234F', ifsc: 'SBIN0001234' };
  const conv = await Promise.all([1, 2].map(() => call('POST', `/trainees/${trainee._id}/convert`, HR, convertBody)));
  const convStatuses = conv.map((x) => x.status).sort();
  check('two simultaneous conversions: one succeeds, one is refused', convStatuses[0] < 300 && convStatuses[1] === 409, show(convStatuses));
  check('exactly one employee exists for the trainee', (await col('employees').countDocuments({ email: trainee.email })) === 1);
  const convertedTrainee = await col('trainees').findOne({ _id: trainee._id });
  const convertedEmployee = await col('employees').findOne({ email: trainee.email });
  check('the trainee points at that employee', String(convertedTrainee.convertedEmployee) === String(convertedEmployee?._id) && convertedTrainee.status === 'Absorbed');
  check('the losing transaction consumed no employee code', (await col('counters').findOne({ prefix: 'EMP' }))?.seq === counterBefore + 1,
    `${counterBefore} → ${(await col('counters').findOne({ prefix: 'EMP' }))?.seq}`);

  // Bulk import, raced on one shared email: the loser writes nothing.
  const importRows = (tag) => [
    { firstName: 'Race', lastName: `${tag}One`, email: `race.${tag}.one@company.com` },
    { firstName: 'Race', lastName: 'Shared', email: 'race.shared@company.com' },
    { firstName: 'Race', lastName: `${tag}Two`, email: `race.${tag}.two@company.com` },
  ].map((row) => ({ ...row, departmentId: String(engineering._id), designation: 'Software Engineer', employmentType: 'Full-Time', joinDate: '2026-02-02', baseSalary: 420000 }));
  const imports = await Promise.all(['a', 'b'].map((tag) => call('POST', '/employees/bulk-import', HR, { employees: importRows(tag) })));
  const winners = imports.filter((x) => x.status === 201).length;
  const raceRows = await col('employees').find({ email: /^race\./ }).toArray();
  check('two overlapping imports: one commits, the other is refused', winners === 1 && imports.some((x) => x.status === 409 || x.status === 422),
    show(imports.map((x) => [x.status, x.body?.message])));
  check('…and the refused import left none of its rows (all or nothing)', raceRows.length === 3
    && raceRows.filter((e) => e.email === 'race.shared@company.com').length === 1, show(raceRows.map((e) => e.email)));

  // Payroll generate (raced) and process. David's structure records DA.
  await col('salarystructures').updateOne({ employee: david._id }, { $set: { dearnessAllowance: 4000 } });
  const gens = await Promise.all([1, 2].map(() => call('POST', '/payroll/generate', PAY, { cycle: month, force: true })));
  const genStatuses = gens.map((x) => x.status).sort();
  check('two simultaneous generates of one cycle: one runs, one gets 409', genStatuses[0] < 300 && genStatuses[1] === 409,
    show(gens.map((x) => [x.status, x.body?.message])));
  check('no payroll run is left "running"', (await col('payrollruns').countDocuments({ status: 'running' })) === 0);
  const cycleCount = await col('payrollrecords').countDocuments({ cycleKey: month });
  const dupPayslips = await col('payrollrecords').aggregate([{ $match: { cycleKey: month } }, { $group: { _id: '$employee', n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }]).toArray();
  check('one payslip per employee for the cycle', cycleCount > 0 && dupPayslips.length === 0, `${cycleCount} payslips, ${dupPayslips.length} duplicated`);
  const davidSlip = await col('payrollrecords').findOne({ employee: david._id, cycleKey: month });
  const others0 = await col('payrollrecords').countDocuments({ cycleKey: month, 'allowances.dearnessAllowance': { $ne: null }, employee: { $ne: david._id } });
  check('DA from the structure reaches the payslip (pro-rated, inside total allowances); unrecorded DA stays null',
    davidSlip?.allowances?.dearnessAllowance > 0 && davidSlip.allowances.dearnessAllowance <= 4000
    && davidSlip.allowances.totalAllowances >= davidSlip.allowances.dearnessAllowance && others0 === 0, show(davidSlip?.allowances));
  r = await call('POST', '/payroll/process', PAY, { cycle: month, status: 'Paid' });
  check('process marks the cycle Paid', r.status === 200
    && (await col('payrollrecords').countDocuments({ cycleKey: month, status: { $ne: 'Paid' } })) === 0, `${r.status} ${show(r.body?.message)}`);
  r = await call('GET', '/dashboard', SUPER);
  check('the dashboard payroll block now reports every payslip paid', r.body?.data?.payroll?.paidCount === cycleCount, show(r.body?.data?.payroll));

  // Full & Final: create (raced) → submit → approve → paid.
  await col('systemsettings').updateOne({ key: 'SYSTEM' }, { $set: { fnfRules: {
    ...DEFAULT_SETTINGS.fnfRules, noticePeriodDefaultDays: 30, noticeServedDayCount: 'CALENDAR_INCLUSIVE',
    noticeRecoveryBasis: 'BASIC', noticeRecoveryDivisor: '30', leaveEncashmentBasis: 'BASIC', leaveEncashmentDivisor: '26',
  } } });
  await invalidateSettingsCache();
  const leaver = await Employee.create({
    employeeCode: 'FNF-9001', firstName: 'Leaver', lastName: 'Real', email: 'fnf.real@company.com', department: engineering._id,
    designation: 'Software Engineer', status: 'Separated', separationReason: 'Resigned', joinDate: '2020-06-01',
    resignationDate: dates.shiftDateKey(today, -40), exitDate: dates.shiftDateKey(today, -10), noticePeriodDays: 30, esiEnhancedWageLimit: false,
  });
  await SalaryStructure.create({ employee: leaver._id, effectiveDate: '2020-06-01', annualCTC: 480000, monthlyBaseSalary: 26000, hra: 10000 });
  const fnfCreates = await Promise.all([1, 2].map(() => call('POST', '/fnf', HR, { employeeId: String(leaver._id) })));
  const fnfStatuses = fnfCreates.map((x) => x.status).sort();
  check('two simultaneous F&F creates: one 201, one 409', fnfStatuses[0] === 201 && fnfStatuses[1] === 409, show(fnfCreates.map((x) => [x.status, x.body?.message])));
  check('one active settlement for the leaver', (await col('fnfsettlements').countDocuments({ employee: leaver._id, isActive: true })) === 1);
  const fnfId = fnfCreates.find((x) => x.status === 201)?.body?.data?.id;
  r = await call('POST', `/fnf/${fnfId}/submit`, HR, { note: 'Ready' });
  check('HR submits', r.status === 200 && r.body?.data?.status === 'Submitted', `${r.status} ${show(r.body?.message ?? r.body?.errors)}`);
  r = await call('POST', `/fnf/${fnfId}/approve`, PAY, { note: 'Checked' });
  check('finance approves', r.status === 200 && r.body?.data?.status === 'Approved', `${r.status} ${show(r.body?.message)}`);
  r = await call('POST', `/fnf/${fnfId}/mark-paid`, PAY, { paymentDate: today, paymentReference: 'UTR-REALDB-1' });
  const paidRow = await col('fnfsettlements').findOne({ _id: new mongoose.Types.ObjectId(fnfId) });
  check('marked paid, with the trail and totals frozen', r.status === 200 && paidRow.status === 'Paid' && paidRow.paymentReference === 'UTR-REALDB-1'
    && paidRow.trail.length >= 4 && paidRow.computation?.totals?.complete === true, `${r.status} ${show(r.body?.message)} ${paidRow?.status}`);

  /* ══ Concurrency against the unique indexes ═══════════════════════════ */
  section('Concurrency');
  const clocks = await Promise.all([1, 2, 3].map(() => call('POST', '/attendance/clock-in', HREXEC, {})));
  const ethan = await personaEmployee('ethan.wright@company.com');
  check('three simultaneous clock-ins: exactly one record', (await col('attendancerecords').countDocuments({ employee: ethan._id, date: today })) === 1
    && clocks.filter((x) => x.status < 300).length === 1, show(clocks.map((x) => [x.status, x.body?.message])));
  const otDate = dates.shiftDateKey(today, -1);
  const ots = await Promise.all([1, 2, 3].map(() => call('POST', '/attendance/overtime', EMP, { date: otDate, hours: 2, reason: 'Release support' })));
  check('three simultaneous overtime claims: exactly one active claim', (await col('overtimerequests').countDocuments({ employee: david._id, date: otDate, isActiveClaim: true })) === 1
    && ots.filter((x) => x.status === 201).length === 1 && ots.filter((x) => x.status === 409).length === 2, show(ots.map((x) => [x.status, x.body?.message])));
  const leaveStart = dates.shiftDateKey(today, 21);
  r = await call('POST', '/leave', EMP, { leaveType: 'CL', startDate: leaveStart, endDate: leaveStart, reason: 'Personal errand' });
  check('David applies for leave', r.status === 201, `${r.status} ${show(r.body?.message ?? r.body?.errors)}`);
  const leaveId = r.body?.data?.id;
  const [approve, cancel] = await Promise.all([
    call('PATCH', `/leave/${leaveId}/decision`, HR, { stage: 'Manager', action: 'Approve' }),
    call('PATCH', `/leave/${leaveId}/cancel`, EMP),
  ]);
  const finalLeave = await col('leaverequests').findOne({ _id: new mongoose.Types.ObjectId(leaveId) });
  const consistent = (approve.status === 200 && cancel.status === 200 && finalLeave.status === 'Cancelled')
    || (approve.status === 409 && cancel.status === 200 && finalLeave.status === 'Cancelled')
    || (approve.status === 200 && cancel.status === 409 && finalLeave.status !== 'Cancelled');
  check('approve and cancel at once: the stored state agrees with the responses', consistent,
    `approve ${approve.status} ${show(approve.body?.message)}, cancel ${cancel.status} ${show(cancel.body?.message)}, stored ${finalLeave.status}`);

  /* ══ Projects ═════════════════════════════════════════════════════════ */
  section('Projects, assignments and timesheets');
  const PM = await login('priya.nair@company.com');
  check('the Project Manager persona signs in', Boolean(PM));
  const indexOf = async (name, ixName) => (await col(name).indexes()).find((ix) => ix.name === ixName);
  const codeIx = await indexOf('projects', 'project_code_unique');
  const weekIx = await indexOf('timesheets', 'timesheet_employee_week_unique');
  const clientIx = await indexOf('clients', 'client_name_unique');
  check('unique indexes exist: project code, one timesheet per employee-week, client name',
    codeIx?.unique === true && JSON.stringify(codeIx.key) === '{"code":1}'
    && weekIx?.unique === true && JSON.stringify(weekIx.key) === '{"employee":1,"weekStart":1}' && clientIx?.unique === true,
    show([codeIx, weekIx, clientIx]));
  const anyProject = await col('projects').findOne({});
  const dupCode = await col('projects').insertOne({ ...anyProject, _id: new mongoose.Types.ObjectId() }).then(() => null, (e) => e);
  check('a duplicate project code is refused by the database', dupCode?.code === 11000, show(dupCode?.message));
  const anySheet = await col('timesheets').findOne({});
  const dupSheet = await col('timesheets').insertOne({ ...anySheet, _id: new mongoose.Types.ObjectId() }).then(() => null, (e) => e);
  check('a second timesheet for the same employee and week is refused by the database', dupSheet?.code === 11000, show(dupSheet?.message));

  const narmada = await col('clients').findOne({ name: 'Narmada Infotech Solutions' });
  const priyaEmp = await personaEmployee('priya.nair@company.com');
  const projectBody = (name) => ({
    name, clientId: String(narmada._id), description: '', billingModel: 'TimeAndMaterials', currency: null,
    startDate: dates.shiftDateKey(today, -5), endDate: null, projectManagerId: String(priyaEmp._id), departmentId: null,
    sacCode: '998314', contractValue: null, retainer: null, defaultRates: [], plannedHours: null, notes: '',
  });
  const creates = await Promise.all(['Race A', 'Race B', 'Race C'].map((n) => call('POST', '/projects', PM, projectBody(n))));
  const codes = creates.map((x) => x.body?.data?.code);
  check('three simultaneous project creations get three distinct PRJ codes',
    creates.every((x) => x.status === 201) && new Set(codes).size === 3 && codes.every((c) => /^PRJ-\d{4}$/.test(c)),
    show(creates.map((x) => [x.status, x.body?.data?.code ?? x.body?.message])));

  const p1 = await col('projects').findOne({ name: 'Narmada ERP Rollout' });
  const p2 = await col('projects').findOne({ name: 'Sahyadri Fleet Tracking Platform' });
  const yuki = await col('employees').findOne({ email: 'yuki.nakamura@company.com' });
  check('Yuki starts on the bench with no assignments',
    yuki.allocationStatus === 'Bench' && (await col('projectassignments').countDocuments({ employee: yuki._id })) === 0, show(yuki.allocationStatus));
  const assignBody = (billingRate) => ({
    employeeId: String(yuki._id), role: 'Analyst', allocationPercent: 60, startDate: dates.shiftDateKey(today, -1), endDate: null, billable: true, billingRate,
  });
  const race = await Promise.all([
    call('POST', `/projects/${p1._id}/assignments`, PM, assignBody(1500)),
    call('POST', `/projects/${p2._id}/assignments`, PM, assignBody(null)),
  ]);
  const yukiRows = await col('projectassignments').find({ employee: yuki._id }).toArray();
  check('two simultaneous 60% assignments: exactly one succeeds, the other is refused over 100%',
    race.filter((x) => x.status === 201).length === 1 && race.filter((x) => x.status === 422 && /over 100%/.test(x.body?.message)).length === 1
    && yukiRows.length === 1, show(race.map((x) => [x.status, x.body?.message])));
  check('…and the winner made Yuki Allocated', (await col('employees').findOne({ _id: yuki._id })).allocationStatus === 'Allocated');

  // Derived allocation, recomputed here from the raw collections.
  const rawAssignments = await col('projectassignments').find({}).toArray();
  const rawProjects = new Map((await col('projects').find({}).toArray()).map((x) => [String(x._id), x]));
  const derived = (e) => {
    if (e.status === 'Separated') return null;
    return rawAssignments.some((a) => {
      if (String(a.employee) !== String(e._id)) return false;
      const proj = rawProjects.get(String(a.project));
      if (!proj || proj.status !== 'Active') return false;
      const end = a.endDate ?? proj.endDate ?? null;
      return a.startDate <= today && (!end || end >= today) && (!proj.endDate || proj.endDate >= today);
    }) ? 'Allocated' : 'Bench';
  };
  const mismatched = (await allEmployees()).filter((e) => (e.allocationStatus ?? null) !== derived(e));
  check('every stored allocation equals the derivation from raw assignments', mismatched.length === 0,
    show(mismatched.map((e) => [e.employeeCode, e.allocationStatus, derived(e)])));

  r = await call('GET', `/projects/${p1._id}/hours`, PM);
  const rawSheets = await col('timesheets').find({ projects: p1._id }).toArray();
  const sumLines = (keep) => r2(rawSheets.flatMap((x) => x.lines)
    .filter((l) => String(l.project) === String(p1._id) && keep(l.status)).reduce((a, l) => a + l.totalHours, 0));
  const expectedHours = {
    approved: sumLines((st) => st === 'Approved'), submitted: sumLines((st) => st === 'Submitted'), logged: sumLines((st) => st !== 'Rejected'),
  };
  check('project hours equal the raw timesheet lines', r.status === 200 && r.body.data.totals.approved === expectedHours.approved
    && r.body.data.totals.submitted === expectedHours.submitted && r.body.data.totals.logged === expectedHours.logged && expectedHours.approved > 0,
    `${show(r.body?.data?.totals)} vs ${show(expectedHours)}`);
  check('burn is approved over planned hours', r.body?.data?.burnPercent === r2((expectedHours.approved / p1.plannedHours) * 100), show(r.body?.data?.burnPercent));
  const totalsOk = rawSheets.every((x) => x.lines.every((l) => Math.abs(l.totalHours - l.entries.reduce((a, en) => a + en.hours, 0)) < 0.001)
    && Math.abs(x.totalHours - x.lines.reduce((a, l) => a + l.totalHours, 0)) < 0.001);
  check('stored line and sheet totals equal their entries', totalsOk);
  r = await call('GET', '/timesheets/approvals', PM);
  const pendingRaw = (await col('timesheets').find({ lineStatuses: 'Submitted' }).toArray())
    .filter((x) => String(x.employee) !== String(priyaEmp._id))
    .flatMap((x) => x.lines.filter((l) => l.status === 'Submitted' && String(rawProjects.get(String(l.project))?.projectManager) === String(priyaEmp._id)));
  check('the PM approval queue equals the submitted lines on their projects, own hours excluded',
    r.status === 200 && r.body.data.length === pendingRaw.length && pendingRaw.length > 0, `${r.body?.data?.length} vs ${pendingRaw.length}`);

  /* ══ Invoicing ════════════════════════════════════════════════════════ */
  section('Invoicing on a real replica set');
  // GST is signed off in memory for this process only; the shipped config stays unconfirmed.
  const GST = await import('../src/config/gst.india.js');
  GST.GST_RATES.confirmed = true;
  for (const sac of Object.keys(GST.GST_RATES.rates)) GST.GST_RATES.rates[sac] = 18;
  const { gstinCheckDigit } = await import('../src/config/billing.reference.js');
  const invEngine = await import('../src/engines/invoice.engine.js');
  const orgGstin = `23AAKCA4321B1Z${gstinCheckDigit('23AAKCA4321B1Z')}`;
  await col('systemsettings').updateOne({ key: 'SYSTEM' }, {
    $set: {
      'organization.gstin': orgGstin, 'invoicing.bankAccountName': 'AL KHOMASI SOFTWARE PRIVATE LIMITED', 'invoicing.bankName': 'Test Bank',
      'invoicing.bankAccountNumber': '123456789012', 'invoicing.bankIfsc': 'TEST0001234',
    },
  });
  await invalidateSettingsCache();
  const numberIx = await indexOf('invoices', 'invoice_number_unique');
  const retainerIx = await indexOf('invoices', 'invoice_retainer_period_unique');
  check('partial unique indexes exist: invoice number and retainer month',
    numberIx?.unique === true && JSON.stringify(numberIx.partialFilterExpression) === '{"number":{"$type":"string"}}'
    && retainerIx?.unique === true && JSON.stringify(retainerIx.partialFilterExpression) === '{"retainerKey":{"$type":"string"}}', show([numberIx, retainerIx]));

  const p5 = await col('projects').findOne({ name: 'Narmada HR Portal Phase 1' });
  const p3 = await col('projects').findOne({ name: 'Brightwater Data Pipeline Support' });
  const manualBody = (i) => ({
    projectId: String(p5._id), source: 'Manual',
    manualLines: [{ description: `Warranty support batch ${i}`, sacCode: '998314', quantity: 3 + i, unit: 'hours', rate: 2200.5, reason: 'Support outside the fixed-price scope' }],
  });
  const N = 12;
  const drafts = [];
  for (let i = 0; i < N; i += 1) {
    const d = await call('POST', '/invoices/draft', PM, manualBody(i));
    await call('POST', `/invoices/${d.body?.data?.id}/submit`, PM, {});
    await call('POST', `/invoices/${d.body?.data?.id}/approve`, PAY, {});
    drafts.push(d.body?.data?.id);
  }
  // The export draft cannot be issued (no LUT, no exchange rate): its refusal must not leave a gap.
  const exportDraft = await col('invoices').findOne({ project: p3._id, status: 'Draft' });
  await call('POST', `/invoices/${exportDraft._id}/submit`, PAY, {});
  await call('POST', `/invoices/${exportDraft._id}/approve`, SUPER, {});
  const fy = invEngine.financialYearOf(today);
  const before = (await col('counters').findOne({ prefix: `INV-${fy}` }))?.seq ?? 0;
  const issues = await Promise.all([
    ...drafts.map((id) => call('POST', `/invoices/${id}/issue`, PAY, {})),
    call('POST', `/invoices/${exportDraft._id}/issue`, SUPER, {}),
  ]);
  const okIssues = issues.filter((x) => x.status === 200);
  const seqs = okIssues.map((x) => Number(x.body.data.number.split('/').pop())).sort((a, b) => a - b);
  const after = (await col('counters').findOne({ prefix: `INV-${fy}` })).seq;
  check(`${N} simultaneous issues get ${N} distinct, gap-free numbers`,
    okIssues.length === N && new Set(seqs).size === N && seqs.every((s, i) => s === before + i + 1) && after === before + N,
    show({ before, after, seqs, statuses: issues.map((x) => [x.status, x.body?.data?.number ?? x.body?.code]) }));
  check('…the refused export issue consumed no number', issues[N].status === 422 && issues[N].body?.code === 'INVOICE_NOT_ISSUABLE', show(issues[N].body?.code));
  check('…every number has the AK/yy-yy/nnnn form', okIssues.every((x) => new RegExp(`^AK/${fy.slice(2, 4)}-${fy.slice(5)}/\\d{4}$`).test(x.body.data.number)));
  const dupNumber = await col('invoices').insertOne({ ...(await col('invoices').findOne({ number: okIssues[0].body.data.number })), _id: new mongoose.Types.ObjectId() }).then(() => null, (e) => e);
  check('a duplicate invoice number is refused by the database', dupNumber?.code === 11000);
  const pdfRes = await fetch(`http://127.0.0.1:${portA}/api/v1/invoices/${okIssues[0].body.data.id}/pdf`, { headers: { Authorization: `Bearer ${PAY}` } });
  const pdfBytes = Buffer.from(await pdfRes.arrayBuffer());
  check('an issued invoice downloads as a PDF from the real database', pdfRes.status === 200 && pdfRes.headers.get('content-type') === 'application/pdf'
    && pdfBytes.subarray(0, 5).toString() === '%PDF-' && await col('auditlogs').countDocuments({ action: 'invoice.pdf_download', entityId: okIssues[0].body.data.id }) === 1,
  show({ status: pdfRes.status, type: pdfRes.headers.get('content-type') }));

  // Hours billed once: four simultaneous drafts of the same approved week.
  const W2from = dates.shiftDateKey((await import('../src/modules/timesheets/timesheet.service.js')).weekStartOf(today), -14);
  const W2to = dates.shiftDateKey(W2from, 6);
  const raceDrafts = await Promise.all([PM, PAY, PM, PAY].map((token) => call('POST', '/invoices/draft', token, {
    projectId: String(p1._id), source: 'Hours', periodFrom: W2from, periodTo: W2to,
  })));
  const won = raceDrafts.filter((x) => x.status === 201);
  const claimsByDate = new Map();
  for (const sheet of await col('timesheets').find({ projects: p1._id, weekStart: W2from }).toArray()) {
    for (const line of sheet.lines.filter((l) => String(l.project) === String(p1._id))) {
      for (const b of line.billing ?? []) for (const d of b.dates) claimsByDate.set(`${sheet._id}|${d}`, (claimsByDate.get(`${sheet._id}|${d}`) ?? 0) + 1);
    }
  }
  check('four simultaneous drafts of the same hours: exactly one wins, every day is claimed once',
    won.length === 1 && raceDrafts.filter((x) => x.status !== 201).every((x) => [409, 422].includes(x.status))
    && claimsByDate.size > 0 && [...claimsByDate.values()].every((n) => n === 1),
    show(raceDrafts.map((x) => [x.status, x.body?.message])));
  const wonHours = r2(won[0].body.data.lines.reduce((s, l) => s + l.quantity, 0));
  const reservedHours = r2((await col('timesheets').find({ projects: p1._id, weekStart: W2from }).toArray())
    .flatMap((x) => x.lines).flatMap((l) => l.billing ?? []).filter((b) => String(b.invoiceId) === won[0].body.data.id).reduce((s, b) => s + b.hours, 0));
  check('…and the winner bills exactly the hours it reserved', wonHours === reservedHours && wonHours > 0, `${wonHours} vs ${reservedHours}`);

  const lastMonthKey = dates.shiftMonthKey(month, -2);
  const raceRetainer = await Promise.all([1, 2, 3].map(() => call('POST', '/invoices/draft', PAY, { projectId: String(p3._id), source: 'Retainer', retainerPeriod: lastMonthKey })));
  check('three simultaneous drafts of one retainer month: exactly one succeeds', raceRetainer.filter((x) => x.status === 201).length === 1
    && raceRetainer.filter((x) => x.status === 409).length === 2, show(raceRetainer.map((x) => [x.status, x.body?.message])));

  // Ageing values, recomputed from the raw invoices.
  const ages = [5, 40, 75, 120];
  for (const [i, days] of ages.entries()) {
    await col('invoices').updateOne({ _id: new mongoose.Types.ObjectId(drafts[i]) }, {
      $set: { invoiceDate: dates.shiftDateKey(today, -days), dueDate: dates.shiftDateKey(today, 30 - days) },
    });
  }
  await call('POST', `/invoices/${drafts[4]}/payments`, PAY, { date: today, amount: 1000, mode: 'NEFT', reference: 'UTR-REALDB-1' });
  r = await call('GET', '/invoices/receivables', PAY);
  const open = await col('invoices').find({ status: { $in: ['Issued', 'PartiallyPaid'] } }).toArray();
  const invBucketOf = (inv) => invEngine.ageingBucket(dates.daysBetweenInclusive(inv.invoiceDate, today) - 1);
  const expectBuckets = Object.fromEntries(invEngine.AGE_BUCKETS.map((b) => [b.key, r2(open.filter((x) => invBucketOf(x) === b.key).reduce((s, x) => s + x.balanceDue, 0))]));
  const gotBuckets = Object.fromEntries((r.body?.data?.buckets ?? []).map((b) => [b.key, b.amountInr]));
  const expectOverdue = open.filter((x) => x.dueDate < today);
  check('receivables ageing equals the raw balances by bucket', r.status === 200 && JSON.stringify(gotBuckets) === JSON.stringify(expectBuckets)
    && Object.values(expectBuckets).filter((v) => v > 0).length === 4, `${show(gotBuckets)} vs ${show(expectBuckets)}`);
  check('…overdue count and total equal the raw invoices past due', r.body.data.overdueCount === expectOverdue.length && near(r.body.data.overdueInr, expectOverdue.reduce((s, x) => s + x.balanceDue, 0))
    && expectOverdue.length === 3, `${r.body.data.overdueCount} vs ${expectOverdue.length}`);
  r = await call('GET', '/invoices/summary', PAY);
  check('finance dashboard outstanding equals the raw open balances', near(r.body?.data?.finance?.outstandingInr, open.reduce((s, x) => s + x.balanceDue, 0)), show(r.body?.data?.finance));
  const paidRaw = await col('invoices').findOne({ _id: new mongoose.Types.ObjectId(drafts[4]) });
  check('a payment moves the invoice to PartiallyPaid with the balance reduced in the same write',
    paidRaw.status === 'PartiallyPaid' && near(paidRaw.balanceDue, paidRaw.totals.total - 1000) && paidRaw.payments.length === 1);

  /* ══ Redis ════════════════════════════════════════════════════════════ */
  section('Redis across instances');
  let child = null;
  const startInstance = (extraEnv = {}) => new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, ['tests/verify-realdb.mjs'], {
      env: { ...process.env, NODE_ENV: 'test', VERIFY_REALDB_CHILD: '1', ...extraEnv },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const timer = setTimeout(() => reject(new Error(`instance did not start: ${out}`)), 30_000);
    proc.stdout.on('data', (chunk) => {
      out += chunk;
      const m = /PORT (\d+)/.exec(out);
      if (m) { clearTimeout(timer); resolve({ proc, port: Number(m[1]) }); }
    });
    proc.stderr.on('data', (chunk) => { out += chunk; });
    proc.on('exit', (code) => { clearTimeout(timer); reject(new Error(`instance exited ${code}: ${out.slice(-800)}`)); });
  });
  const stopInstance = async (instance) => {
    if (!instance) return;
    instance.proc.removeAllListeners('exit');
    instance.proc.kill('SIGTERM');
    await new Promise((res) => { instance.proc.once('exit', res); setTimeout(res, 3000); });
  };

  if (!REDIS_URL) {
    skip('Redis and worker sections', 'REDIS_URL is not set');
  } else {
    // Rate-limit counters: two createApp() instances in this process share the Redis store.
    const appB = createApp();
    const serverB = appB.listen(0, '127.0.0.1');
    await new Promise((res) => serverB.once('listening', res));
    const remaining = async (port) => Number((await callAt(port, 'GET', '/health')).headers.get('ratelimit-remaining'));
    const a1 = await remaining(portA);
    const b1 = await remaining(serverB.address().port);
    const a2 = await remaining(portA);
    check('rate-limit counters are shared: each instance sees the other\'s hits', b1 === a1 - 1 && a2 === a1 - 2, `${a1} → B ${b1} → A ${a2}`);
    await new Promise((res) => serverB.close(res));

    // Cache invalidation across processes over pub/sub.
    try {
      child = await startInstance();
      const before = (await callAt(child.port, 'GET', '/config')).body?.data?.organization?.companyName;
      const settingsNow = (await call('GET', '/settings', SUPER)).body?.data;
      const renamed = `Al Khomasi ${Date.now()}`;
      r = await call('PUT', '/settings/organization', SUPER, { ...settingsNow.organization, companyName: renamed });
      check('instance A saves the organisation settings', r.status === 200, `${r.status} ${show(r.body?.errors ?? r.body?.message)}`);
      await new Promise((res) => setTimeout(res, 150));
      const after = (await callAt(child.port, 'GET', '/config')).body?.data?.organization?.companyName;
      check('instance B (another process, warm cache) sees the change immediately', before && before !== renamed && after === renamed, `${before} → ${after}`);

      // Permissions too: a role change on A applies on B at once.
      const roleNow = (await call('GET', '/roles/Department Manager', SUPER)).body?.data;
      const okBefore = (await callAt(child.port, 'GET', `/reports/data?month=${month}`, MGR)).status;
      r = await call('PUT', '/roles/Department Manager/permissions', SUPER, { permissions: roleNow.permissions.filter((p) => p !== 'reports.view') });
      await new Promise((res) => setTimeout(res, 150));
      const okAfter = (await callAt(child.port, 'GET', `/reports/data?month=${month}`, MGR)).status;
      check('a permission revoked on A is enforced on B immediately', r.status === 200 && okBefore === 200 && okAfter === 403, `${r.status} ${okBefore} → ${okAfter}`);
      await call('PUT', '/roles/Department Manager/permissions', SUPER, { permissions: roleNow.permissions });
    } catch (err) {
      check('second API instance', false, err.message);
    } finally {
      await stopInstance(child);
    }

    // /health with Redis up, then down — on a separate Redis so the shared one is never touched.
    const outage = await separateRedis();
    try {
      const inst = await startInstance({ REDIS_URL: `redis://127.0.0.1:${outage.port}/1` });
      const up = await callAt(inst.port, 'GET', '/health');
      check('/health is 200 with Redis up', up.status === 200 && up.body?.data?.status === 'ok', `${up.status} ${show(up.body)}`);
      await outage.stop();
      await new Promise((res) => setTimeout(res, 300));
      const down = await callAt(inst.port, 'GET', '/health');
      check('/health is 503 naming Redis once it is down', down.status === 503 && /Redis/.test(down.body?.message ?? ''), `${down.status} ${show(down.body)}`);
      await stopInstance(inst);
    } catch (err) {
      check('/health against a Redis outage', false, err.message);
    } finally {
      await outage.stop();
    }

    await workerSection();
    await reminderWorkerSection();
  }

  /* ══ Payment reminders: two BullMQ workers on real Redis ═════════════ */
  async function reminderWorkerSection() {
    section('Payment reminders (two workers, real replica set)');
    const { Queue } = await import('bullmq');
    const { startReminderWorker, REMINDER_QUEUE } = await import('../src/modules/invoices/reminder.queue.js');
    const reminderService = await import('../src/modules/invoices/reminder.service.js');
    const { newRedisConnection } = await import('../src/services/redis.service.js');
    const ix = await indexOf('invoicereminders', 'invoice_reminder_step_unique');
    check('the (invoice, step) claim index exists and is unique', ix?.unique === true && JSON.stringify(ix.key) === '{"invoice":1,"step":1}', show(ix));

    // Send at any hour of the test run; the finance mailbox is set.
    await col('systemsettings').updateOne({ key: 'SYSTEM' }, { $set: { 'invoicing.reminderSendTimeIST': '00:00', 'invoicing.financeEmail': 'accounts@alkhomasi.example' } });
    await invalidateSettingsCache();
    const open = await col('invoices').find({ status: { $in: ['Issued', 'PartiallyPaid'] } }).sort({ number: 1 }).toArray();
    const picks = open.slice(-3);
    const offsets = [-7, -1, -40];
    for (const [i, inv] of picks.entries()) {
      await col('invoices').updateOne({ _id: inv._id }, { $set: { invoiceDate: dates.shiftDateKey(today, offsets[i] - 30), dueDate: dates.shiftDateKey(today, offsets[i]) } });
    }
    const pickIds = picks.map((x) => x._id);
    await col('invoicereminders').deleteMany({});
    sent.length = 0;

    const workers = [await startReminderWorker({ tickEveryMs: 3_600_000 }), await startReminderWorker({ tickEveryMs: 3_600_000 })];
    const producer = new Queue(REMINDER_QUEUE, { connection: newRedisConnection('queue'), prefix: `${env.redis.keyPrefix}bull` });
    await Promise.all([producer.add('tick', {}), producer.add('tick', {}), producer.add('tick', {})]);
    const settled = async () => {
      const rows = await col('invoicereminders').find({ invoice: { $in: pickIds } }).toArray();
      return rows.filter((r) => r.status !== 'Skipped').length >= 3 && !rows.some((r) => r.status === 'Claimed') ? rows : null;
    };
    let rows = null;
    for (let i = 0; i < 150 && !(rows = await settled()); i += 1) await new Promise((res) => setTimeout(res, 200));
    // More ticks while the first sends settle: every one must be a no-op.
    await Promise.all([producer.add('tick', {}), producer.add('tick', {})]);
    await new Promise((res) => setTimeout(res, 2000));
    rows = await col('invoicereminders').find({ invoice: { $in: pickIds } }).toArray();
    const sentRows = rows.filter((r) => r.status === 'Sent');
    const expectStep = { [String(picks[0]._id)]: 'overdue-7', [String(picks[1]._id)]: 'overdue-1', [String(picks[2]._id)]: 'overdue-30' };
    check('five ticks across two workers: each due step is sent exactly once',
      sentRows.length === 3 && sentRows.every((r) => expectStep[String(r.invoice)] === r.step)
      && picks.every((p) => sent.filter((m) => m.subject.includes(p.number)).length === 1),
      show({ rows: rows.map((r) => [r.invoiceNumber, r.step, r.status, r.reason]), sent: sent.map((m) => m.subject) }));
    check('…each with the PDF attached, to the client contact, CC the PM and finance',
      sent.filter((m) => picks.some((p) => m.subject.includes(p.number))).every((m) => m.attachments[0]?.contentType === 'application/pdf'
        && m.attachments[0].content.subarray(0, 5).toString() === '%PDF-'
        && /application\/pdf/.test(m.raw) && m.cc.includes('accounts@alkhomasi.example') && m.to.length === 1));
    check('the catch-up invoice recorded its four missed steps as superseded, not sent',
      rows.filter((r) => String(r.invoice) === String(picks[2]._id) && r.code === 'SUPERSEDED').length === 4);
    const byStep = new Map();
    for (const r of rows) byStep.set(`${r.invoice}|${r.step}`, (byStep.get(`${r.invoice}|${r.step}`) ?? 0) + 1);
    check('one row per (invoice, step)', [...byStep.values()].every((n) => n === 1));
    const claims = await Promise.all([1, 2, 3, 4].map(() => reminderService.claimDueReminders(new Date())));
    check('four direct claims at once after the sends: nothing left to claim', claims.every((c) => c.filter((x) => x).length === 0), show(claims));
    const dupe = await col('invoicereminders').insertOne({ invoice: picks[0]._id, step: 'overdue-7', status: 'Claimed' }).then(() => null, (e) => e);
    check('the database refuses a second row for a sent step', dupe?.code === 11000);
    const rowsAudit = await col('auditlogs').countDocuments({ action: 'invoice.reminder_sent', entityId: { $in: pickIds.map(String) } });
    check('each send is audited once', rowsAudit === 3, String(rowsAudit));

    await producer.obliterate({ force: true }).catch(() => {});
    await producer.close();
    for (const w of workers) await w.close();
  }

  /* ══ BullMQ report worker ═════════════════════════════════════════════ */
  async function workerSection() {
    section('Report worker (BullMQ on real Redis)');
    const ExcelJS = (await import('exceljs')).default;
    const { Queue } = await import('bullmq');
    const { startSchedulerWorker, QUEUE_NAME } = await import('../src/modules/reports/scheduler.queue.js');
    const { newRedisConnection } = await import('../src/services/redis.service.js');
    const owner = await col('users').findOne({ email: 'eleanor.vance@company.com' });
    const mgrUser = await col('users').findOne({ email: 'sophia.chen@company.com' });
    const past = new Date(Date.now() - 60_000).toISOString();
    const mk = (name, format, createdBy) => ({
      name, reportType: 'Overview', frequency: 'Daily', dayOfWeek: '', dayOfMonth: 1, timeOfDay: '09:00',
      recipients: ['finance@alkhomasi.example'], format, filters: { month }, isActive: true, nextRunAt: past,
      createdBy, createdByName: 'x', lastRunStatus: null, lastError: '', createdAt: new Date(), updatedAt: new Date(),
    });
    await col('scheduledreports').updateMany({}, { $set: { isActive: false } });
    const { insertedIds } = await col('scheduledreports').insertMany([
      mk('Real XLSX', 'XLSX', owner._id), mk('Real CSV', 'CSV', owner._id), mk('Lost access', 'XLSX', mgrUser._id),
    ]);
    const [xlsxId, csvId, lostId] = Object.values(insertedIds);
    const roleNow = (await call('GET', '/roles/Department Manager', SUPER)).body?.data;
    await call('PUT', '/roles/Department Manager/permissions', SUPER, { permissions: roleNow.permissions.filter((p) => p !== 'reports.view') });

    sent.length = 0;
    const workers = [await startSchedulerWorker(), await startSchedulerWorker()];
    const producer = new Queue(QUEUE_NAME, { connection: newRedisConnection('queue'), prefix: `${env.redis.keyPrefix}bull` });
    // Two ticks at once, one per worker: the claims race; each schedule must run once.
    await Promise.all([producer.add('tick', {}), producer.add('tick', {})]);
    const settled = async () => {
      const rows = await col('scheduledreports').find({ _id: { $in: [xlsxId, csvId, lostId] } }).toArray();
      return rows.every((x) => ['Succeeded', 'Failed'].includes(x.lastRunStatus)) ? rows : null;
    };
    let rows = null;
    for (let i = 0; i < 100 && !(rows = await settled()); i += 1) await new Promise((res) => setTimeout(res, 200));
    await new Promise((res) => setTimeout(res, 1500)); // let any duplicate send surface
    rows = rows ?? (await col('scheduledreports').find({ _id: { $in: [xlsxId, csvId, lostId] } }).toArray());
    const get = (id) => rows.find((x) => String(x._id) === String(id));
    const status = (await call('GET', '/reports/scheduler-status', SUPER)).body?.data;
    check('scheduler status sees a live worker (heartbeat in Redis)', status?.available === true && status.workerOnline === true, show(status));
    check('both deliverable schedules ran and recorded success', get(xlsxId)?.lastRunStatus === 'Succeeded' && get(csvId)?.lastRunStatus === 'Succeeded',
      show(rows.map((x) => [x.name, x.lastRunStatus, x.lastError])));
    const bySubject = (name) => sent.filter((m) => m.subject.includes(name));
    check('each ran exactly once across two workers and two ticks', bySubject('Real XLSX').length === 1 && bySubject('Real CSV').length === 1,
      show(sent.map((m) => m.subject)));
    check('the next run moved into the future', [xlsxId, csvId].every((id) => get(id)?.nextRunAt > new Date().toISOString()));

    const xlsx = bySubject('Real XLSX')[0]?.attachments?.[0];
    if (xlsx) {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(xlsx.content);
      const names = wb.worksheets.map((w) => w.name);
      const headcountCell = [];
      wb.worksheets.forEach((w) => w.eachRow((row) => {
        const vals = row.values.slice(1).map(String);
        if (/headcount/i.test(vals[0] ?? '')) headcountCell.push(vals);
      }));
      check('the XLSX attachment is a real workbook with report sheets', xlsx.filename.endsWith('.xlsx') && names.length >= 2 && wb.worksheets.some((w) => w.rowCount > 1),
        `${xlsx.filename} sheets ${show(names)}`);
      const workforceHeadcount = cur.length + 2 + 1 + 3; // temp staff, converted trainee, imported race rows
      const all = wb.worksheets.flatMap((w) => { const out = []; w.eachRow((row) => out.push(row.values.slice(1))); return out; });
      check('…carrying the live headcount', all.some((vals) => vals.some((v) => Number(v) === workforceHeadcount)),
        `expected ${workforceHeadcount} somewhere; headcount rows ${show(headcountCell)}`);
    } else {
      check('the XLSX attachment exists', false, 'no XLSX email was sent');
    }
    const csv = bySubject('Real CSV')[0]?.attachments?.[0];
    check('the CSV attachment parses into rows', csv && csv.filename.endsWith('.csv') && String(csv.content).split('\n').filter(Boolean).length > 3, csv?.filename);

    const lost = get(lostId);
    check('an owner without reports.view: failed and deactivated, never sent', lost?.lastRunStatus === 'Failed' && lost.isActive === false
      && /permission to view reports/.test(lost.lastError) && bySubject('Lost access').length === 0, show(lost && [lost.lastRunStatus, lost.isActive, lost.lastError]));
    check('…and the owner is notified', (await col('notifications').countDocuments({ recipient: mgrUser._id, title: /Report schedule paused: Lost access/ })) === 1);

    await call('PUT', '/roles/Department Manager/permissions', SUPER, { permissions: roleNow.permissions });
    await producer.obliterate({ force: true }).catch(() => {});
    await producer.close();
    for (const w of workers) await w.close();
  }

  /** A throwaway Redis for the outage test: its own server when available, otherwise a proxy to the shared one. */
  async function separateRedis() {
    const port = 6390 + Math.floor(Math.random() * 50);
    const probe = spawnSync('redis-server', ['--version'], { encoding: 'utf8' });
    if (probe.status === 0 && process.env.REALDB_REDIS_PROXY !== '1') {
      spawnSync('redis-server', ['--port', String(port), '--daemonize', 'yes', '--save', '', '--appendonly', 'no']);
      await new Promise((res) => setTimeout(res, 300));
      let stopped = false;
      return { port, async stop() { if (!stopped) { stopped = true; spawnSync('redis-cli', ['-p', String(port), 'shutdown', 'nosave']); } } };
    }
    const target = new URL(REDIS_URL);
    const sockets = new Set();
    const server = net.createServer((client) => {
      const upstream = net.connect(Number(target.port || 6379), target.hostname);
      sockets.add(client); sockets.add(upstream);
      client.pipe(upstream).pipe(client);
      const end = () => { client.destroy(); upstream.destroy(); };
      client.on('error', end); upstream.on('error', end);
    });
    await new Promise((res) => server.listen(port, '127.0.0.1', res));
    let stopped = false;
    return {
      port,
      async stop() {
        if (stopped) return;
        stopped = true;
        sockets.forEach((s) => s.destroy());
        await new Promise((res) => server.close(res));
      },
    };
  }

  /* ── Teardown ──────────────────────────────────────────────────────── */
  await new Promise((res) => serverA.close(res));
  await mongoose.connection.dropDatabase();
  await disconnectDatabase();
  if (redisAdmin) { await clearRedisPrefix(redisAdmin); await redisAdmin.quit(); }
  await closeRedis();

  console.log(`\n${'='.repeat(62)}`);
  console.log(`  PASSED: ${passed}    FAILED: ${failed}    SKIPPED: ${skipped}`);
  if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }
  console.log('='.repeat(62));
  process.exit(failed ? 1 : 0);
}
