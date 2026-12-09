/**
 * Grows a seeded (`seed --fresh`) LOCAL database to a load-test size by
 * cloning its own documents: employees, a year of attendance, payslips,
 * leave, projects, invoices, appraisals and audit rows. For measuring query
 * plans and response times only — never point it at real data.
 *
 *   MONGODB_URI=mongodb://127.0.0.1:27017/ems_perf?replicaSet=rs0 \
 *     node scripts/perf/seed-large.mjs --employees 2000 --cycles 24 --projects 300 --invoices 5000
 *
 * Raw inserts (bypassing hooks) so it finishes in minutes; the shapes are the
 * seed's own, so the API reads them like any other record.
 */
import mongoose from 'mongoose';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
  if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1]]);
  return acc;
}, []));
const N_EMP = Number(args.employees ?? 2000);
const N_CYCLES = Number(args.cycles ?? 24);
const N_PROJECTS = Number(args.projects ?? 300);
const N_INVOICES = Number(args.invoices ?? 5000);
const N_AUDIT = Number(args.audit ?? 100000);

const uri = process.env.MONGODB_URI;
if (!uri || !/127\.0\.0\.1|localhost/.test(uri)) throw new Error('Set MONGODB_URI to a local database.');
await mongoose.connect(uri);
const db = mongoose.connection.db;
const oid = () => new mongoose.Types.ObjectId();
const pick = (arr, i) => arr[i % arr.length];
const dateKey = (d) => d.toISOString().slice(0, 10);

async function insertChunks(name, docs) {
  for (let i = 0; i < docs.length; i += 5000) {
    await db.collection(name).insertMany(docs.slice(i, i + 5000), { ordered: false });
  }
  console.log(`  ${name.padEnd(22)} +${docs.length}`);
}

const employees = await db.collection('employees').find({}).toArray();
const departments = await db.collection('departments').find({}).toArray();
const template = employees.find((e) => e.status === 'Active') ?? employees[0];
const now = new Date();

// Employees
const newEmployees = [];
for (let i = employees.length; i < N_EMP; i += 1) {
  const base = pick(employees, i);
  const dept = pick(departments, i);
  const code = `EMP-${String(5000 + i).padStart(5, '0')}`;
  newEmployees.push({
    ...template, ...base,
    _id: oid(), employeeCode: code, firstName: `Load${i}`, lastName: `Tester${i % 97}`,
    email: `load.tester${i}@perf.example`, phone: `+9198${String(10000000 + i).slice(-8)}`,
    department: dept._id, status: 'Active', manager: base.manager ?? null, avatarKey: null,
    documents: [], timeline: [], createdAt: now, updatedAt: now,
  });
}
await insertChunks('employees', newEmployees);
const allEmployees = [...employees, ...newEmployees];

// Attendance: one year of weekdays
const attTemplate = await db.collection('attendancerecords').findOne({ status: 'Present' }) ?? {};
const days = [];
for (let d = 365; d >= 1; d -= 1) {
  const day = new Date(now.getTime() - d * 86400000);
  if (day.getUTCDay() !== 0 && day.getUTCDay() !== 6) days.push(dateKey(day));
}
const existingAtt = new Set((await db.collection('attendancerecords').find({}, { projection: { employee: 1, date: 1 } }).toArray())
  .map((a) => `${a.employee}|${a.date}`));
let att = [];
let attTotal = 0;
for (const [ei, e] of allEmployees.entries()) {
  for (const [di, day] of days.entries()) {
    if (existingAtt.has(`${e._id}|${day}`)) continue;
    const late = (ei + di) % 11 === 0;
    att.push({
      ...attTemplate, _id: oid(), employee: e._id, date: day,
      status: (ei + di) % 37 === 0 ? 'Absent' : late ? 'Late' : 'Present',
      clockIn: `${day}T03:${late ? '55' : '30'}:00.000Z`, clockOut: `${day}T12:30:00.000Z`,
      breaks: [], createdAt: now, updatedAt: now,
    });
    if (att.length >= 50000) { await db.collection('attendancerecords').insertMany(att, { ordered: false }); attTotal += att.length; att = []; }
  }
}
if (att.length) { await db.collection('attendancerecords').insertMany(att, { ordered: false }); attTotal += att.length; }
console.log(`  ${'attendancerecords'.padEnd(22)} +${attTotal}`);

// Payslips
const slips = [];
for (let c = 1; c <= N_CYCLES; c += 1) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - c, 1));
  const cycleKey = d.toISOString().slice(0, 7);
  const label = d.toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  for (const e of allEmployees) {
    const base = e.baseSalary || 50000;
    slips.push({
      _id: oid(), payrollCycle: label, cycleKey, employee: e._id, statusAtProcessing: 'Active',
      baseSalary: base, allowances: { hra: Math.round(base * 0.4) }, deductions: { pf: Math.round(base * 0.12) },
      grossSalary: Math.round(base * 1.4), netSalary: Math.round(base * 1.28), paymentDate: `${cycleKey}-28`,
      paymentMethod: 'Bank Transfer', status: 'Paid', isLocked: true, auditTrail: [], __v: 0, createdAt: now, updatedAt: now,
    });
  }
}
await insertChunks('payrollrecords', slips);

// Leave
const leaveTemplate = await db.collection('leaverequests').findOne({});
if (leaveTemplate) {
  const leaves = [];
  for (const [ei, e] of allEmployees.entries()) {
    for (let k = 0; k < 4; k += 1) {
      const start = days[(ei * 7 + k * 50) % days.length];
      leaves.push({ ...leaveTemplate, _id: oid(), employee: e._id, startDate: start, endDate: start, comments: [], createdAt: now, updatedAt: now });
    }
  }
  await insertChunks('leaverequests', leaves);
}

// Projects
const projects = await db.collection('projects').find({}).toArray();
const newProjects = [];
for (let i = projects.length; i < N_PROJECTS; i += 1) {
  newProjects.push({ ...pick(projects, i), _id: oid(), code: `PRJ-${String(1000 + i).padStart(4, '0')}`, name: `Load project ${i}`, createdAt: now, updatedAt: now });
}
await insertChunks('projects', newProjects);
const allProjects = [...projects, ...newProjects];

// Invoices
const invoices = await db.collection('invoices').find({}).toArray();
const STATUSES = ['Draft', 'PendingApproval', 'Approved', 'Issued', 'PartiallyPaid', 'Paid', 'Cancelled'];
const newInvoices = [];
for (let i = invoices.length; i < N_INVOICES; i += 1) {
  const base = pick(invoices, i);
  const p = pick(allProjects, i);
  const status = pick(STATUSES, i);
  const issued = ['Issued', 'PartiallyPaid', 'Paid'].includes(status);
  const day = days[i % days.length];
  newInvoices.push({
    ...base, _id: oid(), status, project: p._id, projectCode: p.code, projectName: p.name,
    client: p.client ?? base.client, projectManager: p.projectManager ?? base.projectManager,
    number: issued ? `LD/${String(i).padStart(6, '0')}` : null, sequence: issued ? i : null,
    retainerKey: null, invoiceDate: day, dueDate: day, createdAt: now, updatedAt: now,
  });
}
await insertChunks('invoices', newInvoices);

// Appraisals
const reviewTemplate = await db.collection('performancereviews').findOne({});
const goalTemplate = await db.collection('performancegoals').findOne({});
const reviews = [];
const goals = [];
for (const [ei, e] of allEmployees.entries()) {
  for (const cycle of ['Load H1', 'Load H2']) {
    reviews.push({ ...reviewTemplate, _id: oid(), employee: e._id, cycleName: cycle, rating: 2 + (ei % 30) / 10, createdAt: now, updatedAt: now });
  }
  for (let k = 0; k < 2; k += 1) goals.push({ ...goalTemplate, _id: oid(), employee: e._id, title: `Load goal ${k}`, progress: (ei * 13 + k) % 100, createdAt: now, updatedAt: now });
}
await insertChunks('performancereviews', reviews);
await insertChunks('performancegoals', goals);

// Audit trail
const auditTemplate = await db.collection('auditlogs').findOne({});
if (auditTemplate) {
  const rows = [];
  for (let i = 0; i < N_AUDIT; i += 1) {
    rows.push({ ...auditTemplate, _id: oid(), timestamp: new Date(now.getTime() - i * 60000), createdAt: new Date(now.getTime() - i * 60000) });
  }
  await insertChunks('auditlogs', rows);
}

await mongoose.disconnect();
console.log('Done.');
