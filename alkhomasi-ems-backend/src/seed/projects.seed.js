/**
 * Demo clients, projects, assignments, milestones and timesheets.
 *
 * Dates are relative to the day the seed runs (IST), so assignments are
 * current whenever it is run. Hours follow the attendance and leave the seed
 * already wrote: nobody logs hours on a day they were absent or on approved
 * leave, and daily hours are their allocation of an 8-hour day.
 */
import crypto from 'crypto';
import {
  Client, Project, ProjectAssignment, Timesheet, Department, AttendanceRecord, LeaveRequest, SystemSettings, Invoice, User,
} from '../models/index.js';
import { LEAVE_GRANTED_STATUSES } from '../models/leave.model.js';
import { nextSequence } from '../models/counter.model.js';
import { todayKey, shiftDateKey, eachDateBetween } from '../utils/dates.js';
import { gstinCheckDigit, gstCodeOfState } from '../config/billing.reference.js';
import { isWeekend, isHoliday } from '../engines/attendance.engine.js';
import { DEFAULT_SETTINGS } from '../modules/settings/settings.defaults.js';
import { recomputeAllocation } from '../modules/projects/allocation.js';
import { weekStartOf } from '../modules/timesheets/timesheet.service.js';
import { createDraft } from '../modules/invoices/invoice.service.js';
import { logger } from '../config/logger.js';

/** A GSTIN with its real check character, for the given state and PAN. */
const gstin = (state, pan) => {
  const first14 = `${gstCodeOfState(state)}${pan}1Z`;
  return `${first14}${gstinCheckDigit(first14)}`;
};

export const SEED_CLIENTS = [
  {
    name: 'Narmada Infotech Solutions', legalName: 'Narmada Infotech Solutions Private Limited', type: 'Domestic',
    pan: 'AACCN4821K', gstinFor: 'Madhya Pradesh', country: 'IN', currency: 'INR', paymentTermsDays: 30,
    billingAddress: { line1: '4th Floor, Shalimar Corporate Centre', line2: 'South Tukoganj', city: 'Indore', state: 'Madhya Pradesh', postalCode: '452001' },
    contactName: 'Ritu Malviya', contactEmail: 'ritu.malviya@narmadainfotech.in', contactPhone: '9826012345',
  },
  {
    name: 'Sahyadri Logistics', legalName: 'Sahyadri Logistics Limited', type: 'Domestic',
    pan: 'AAGCS7315R', gstinFor: 'Maharashtra', country: 'IN', currency: 'INR', paymentTermsDays: 45,
    billingAddress: { line1: 'Plot 22, Phase II', line2: 'Hinjawadi Rajiv Gandhi Infotech Park', city: 'Pune', state: 'Maharashtra', postalCode: '411057' },
    contactName: 'Anand Kulkarni', contactEmail: 'anand.kulkarni@sahyadrilogistics.in', contactPhone: '9822098765',
  },
  {
    name: 'Brightwater Analytics', legalName: 'Brightwater Analytics Inc.', type: 'Export',
    pan: null, gstinFor: null, country: 'US', currency: 'USD', paymentTermsDays: 60,
    billingAddress: { line1: '310 Lexington Avenue', line2: 'Suite 1200', city: 'New York', state: 'New York', postalCode: '10017' },
    contactName: 'Megan Hale', contactEmail: 'megan.hale@brightwateranalytics.us', contactPhone: '+1 212 555 0148',
  },
  {
    name: 'Al Noor Trading', legalName: 'Al Noor General Trading LLC', type: 'Export',
    pan: null, gstinFor: null, country: 'AE', currency: 'AED', paymentTermsDays: 30,
    billingAddress: { line1: 'Office 1704, Al Moosa Tower 2', line2: 'Sheikh Zayed Road', city: 'Dubai', state: null, postalCode: 'PO Box 4471' },
    contactName: 'Faisal Al Mansoori', contactEmail: 'faisal@alnoortrading.ae', contactPhone: '+971 4 331 2290',
  },
];

/*
 * `start`/`end` are days from the seed date. Amounts are the contract terms of
 * each project, in its own currency; milestones add up to no more than the
 * contract value.
 */
export const SEED_PROJECTS = [
  {
    name: 'Narmada ERP Rollout', client: 'Narmada Infotech Solutions', billingModel: 'TimeAndMaterials', status: 'Active',
    pm: 'priya.nair@company.com', dept: 'Engineering', start: -70, end: 120, sacCode: '998314', plannedHours: 1200,
    description: 'Implementation and rollout of the ERP modules across Narmada\'s three branches.',
    defaultRates: [{ designation: 'Software Engineer', hourlyRate: 1800 }, { designation: 'Senior Software Engineer', hourlyRate: 2600 }],
    team: [
      { email: 'david.kim@company.com', role: 'Backend developer', percent: 60, start: -60, billable: true },
      { email: 'tomas.alvarez@company.com', role: 'Integration developer', percent: 100, start: -60, billable: true, rate: 1750 },
      { email: 'grace.whitfield@company.com', role: 'Technical lead', percent: 50, start: -40, billable: true },
      { email: 'priya.nair@company.com', role: 'Delivery lead', percent: 20, start: -70, billable: false },
      // Serving notice: ends on the last working day.
      { email: 'owen.fletcher@company.com', role: 'Functional consultant', percent: 30, start: -25, endAtExit: true, billable: true, rate: 1500 },
    ],
  },
  {
    name: 'Sahyadri Fleet Tracking Platform', client: 'Sahyadri Logistics', billingModel: 'FixedPrice', status: 'Active',
    pm: 'priya.nair@company.com', dept: 'Engineering', start: -100, end: 60, sacCode: '998314', plannedHours: 900, contractValue: 1800000,
    description: 'GPS fleet tracking web and mobile platform, delivered against three milestones.',
    milestones: [
      { name: 'Discovery and design', description: 'Workshops, architecture and UI designs signed off.', due: -75, percentage: 20, status: 'Completed', completed: -76 },
      { name: 'MVP release', description: 'Live tracking for the Pune fleet.', due: 10, amount: 720000, status: 'InProgress' },
      { name: 'Production rollout', description: 'All depots, reporting and handover.', due: 55, percentage: 40, status: 'Pending' },
    ],
    team: [
      { email: 'david.kim@company.com', role: 'Mobile developer', percent: 40, start: -90, end: 60, billable: true },
      { email: 'arjun.mehta@company.com', role: 'Full-stack developer', percent: 100, start: -90, billable: true },
      { email: 'nadia.kowalski@company.com', role: 'QA engineer', percent: 50, start: -80, billable: true },
    ],
  },
  {
    name: 'Brightwater Data Pipeline Support', client: 'Brightwater Analytics', billingModel: 'Retainer', status: 'Active',
    pm: 'eleanor.vance@company.com', dept: 'Engineering', start: -150, end: null, sacCode: '998313', plannedHours: null,
    retainer: { monthlyAmount: 8500, billingDay: 1 },
    description: 'Monthly support and enhancement retainer for the analytics data pipelines.',
    team: [
      { email: 'peter.ashworth@company.com', role: 'Data engineer', percent: 50, start: -150, billable: true },
      { email: 'kwame.boateng@company.com', role: 'Support lead', percent: 30, start: -120, billable: true },
    ],
  },
  {
    name: 'Al Noor Inventory Mobile App', client: 'Al Noor Trading', billingModel: 'TimeAndMaterials', status: 'Draft',
    pm: 'priya.nair@company.com', dept: 'Engineering', start: 14, end: 180, sacCode: null, plannedHours: 600,
    description: 'Inventory and stock-count mobile app for the Dubai warehouses. Awaiting contract signature.',
    team: [
      { email: 'sofia.rossi@company.com', role: 'Mobile developer', percent: 50, start: 14, billable: true, rate: 95 },
    ],
  },
  {
    name: 'Narmada HR Portal Phase 1', client: 'Narmada Infotech Solutions', billingModel: 'FixedPrice', status: 'Completed',
    pm: 'priya.nair@company.com', dept: 'Engineering', start: -200, end: -40, sacCode: '998314', plannedHours: 500, contractValue: 650000,
    description: 'Employee self-service portal, first phase. Delivered and accepted.',
    milestones: [
      { name: 'Portal build', description: 'Self-service modules complete.', due: -90, percentage: 60, status: 'Completed', completed: -92 },
      { name: 'Acceptance', description: 'User acceptance and go-live.', due: -45, percentage: 40, status: 'Completed', completed: -42 },
    ],
    team: [
      { email: 'sofia.rossi@company.com', role: 'Frontend developer', percent: 100, start: -200, end: -40, billable: true },
    ],
  },
  {
    name: 'Sahyadri Warehouse Analytics', client: 'Sahyadri Logistics', billingModel: 'TimeAndMaterials', status: 'OnHold',
    pm: 'priya.nair@company.com', dept: 'Engineering', start: -30, end: 150, sacCode: '998313', plannedHours: 400,
    description: 'Warehouse throughput dashboards. On hold while the client finalises its data-sharing agreement.',
    holdReason: 'Client data-sharing agreement pending.',
    team: [
      { email: 'ishaan.verma@company.com', role: 'Analytics developer', percent: 50, start: -30, billable: true, rate: 1500 },
    ],
  },
];

const nameOf = (e) => `${e.firstName} ${e.lastName}`;
const quarter = (h) => Math.round(h * 4) / 4;

export async function seedProjects(employees) {
  const today = todayKey();
  const at = (days) => (days === null || days === undefined ? null : shiftDateKey(today, days));
  const byEmail = new Map([...employees.values()].map(({ employee }) => [employee.email, employee]));
  const departments = new Map((await Department.find({}).select('name').lean()).map((d) => [d.name, d._id]));

  const clients = new Map();
  for (const c of SEED_CLIENTS) {
    const { gstinFor, ...fields } = c;
    const doc = await Client.findOneAndUpdate(
      { nameKey: c.name.toLowerCase() },
      {
        $setOnInsert: {
          ...fields,
          nameKey: c.name.toLowerCase(),
          gstin: gstinFor ? gstin(gstinFor, c.pan) : null,
          billingAddress: { ...c.billingAddress, stateCode: c.type === 'Domestic' ? gstCodeOfState(c.billingAddress.state) : null },
          status: 'Active',
          createdBy: 'Seed',
          // The demo clients receive payment reminders; real clients make the choice on the form.
          remindersEnabled: true,
          remindersChangedBy: 'Seed',
          remindersChangedAt: new Date(),
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    clients.set(c.name, doc);
  }

  const seedActor = (email) => {
    const e = byEmail.get(email);
    return { by: nameOf(e), byId: String(e._id) };
  };

  let createdProjects = 0;
  let createdAssignments = 0;
  const projects = [];
  for (const p of SEED_PROJECTS) {
    const pm = byEmail.get(p.pm);
    const client = clients.get(p.client);
    let doc = await Project.findOne({ name: p.name });
    if (!doc) {
      const code = `PRJ-${String(await nextSequence('PRJ')).padStart(4, '0')}`;
      const pmActor = seedActor(p.pm);
      const trail = [{ action: 'create', fromStatus: null, toStatus: 'Draft', note: '', ...pmActor, at: new Date() }];
      if (p.status !== 'Draft') trail.push({ action: 'status', fromStatus: 'Draft', toStatus: 'Active', note: '', ...pmActor, at: new Date() });
      if (p.status === 'OnHold' || p.status === 'Completed') {
        trail.push({ action: 'status', fromStatus: 'Active', toStatus: p.status, note: p.holdReason ?? '', ...pmActor, at: new Date() });
      }
      doc = await Project.create({
        code, name: p.name, client: client._id, description: p.description, billingModel: p.billingModel,
        currency: client.currency, startDate: at(p.start), endDate: at(p.end), status: p.status,
        projectManager: pm._id, department: departments.get(p.dept) ?? null, sacCode: p.sacCode,
        contractValue: p.contractValue ?? null, retainer: p.retainer ?? null, defaultRates: p.defaultRates ?? [],
        plannedHours: p.plannedHours, notes: '',
        milestones: (p.milestones ?? []).map((m) => ({
          id: crypto.randomUUID(), name: m.name, description: m.description, dueDate: at(m.due),
          amount: m.amount ?? null, percentage: m.percentage ?? null, status: m.status,
          completedOn: m.completed !== undefined ? at(m.completed) : null,
          completedBy: m.completed !== undefined ? pmActor.by : null,
          completedById: m.completed !== undefined ? pmActor.byId : null,
        })),
        trail, createdBy: pmActor.by, createdById: pmActor.byId,
      });
      createdProjects += 1;
    }
    for (const t of p.team) {
      const e = byEmail.get(t.email);
      if (!e) continue;
      const startDate = at(t.start);
      if (await ProjectAssignment.findOne({ project: doc._id, employee: e._id }).select('_id').lean()) continue;
      await ProjectAssignment.create({
        project: doc._id, employee: e._id, role: t.role, allocationPercent: t.percent, startDate,
        endDate: t.endAtExit ? e.exitDate : at(t.end), billable: t.billable, billingRate: t.rate ?? null,
        createdBy: nameOf(pm), createdById: String(pm._id),
      });
      createdAssignments += 1;
    }
    projects.push({ seed: p, doc });
  }

  const sheets = await seedTimesheets(projects, byEmail, today);
  const allocation = await recomputeAllocation({ day: today });
  const drafts = await seedInvoiceDrafts(projects, today);
  logger.info(`  projects ........ ${createdProjects} projects, ${SEED_CLIENTS.length} clients, ${createdAssignments} assignments, ${sheets} timesheets`);
  logger.info(`  invoices ........ ${drafts} draft invoice(s); none issued (GST, LUT and bank details await finance)`);
  logger.info(`  allocation ...... ${allocation.scanned} employees derived from assignments`);
}

/**
 * Three finished weeks and the current one. The oldest two are approved, the
 * last finished week is submitted (one line rejected for a correction), and
 * this week is a draft up to yesterday.
 */
async function seedTimesheets(projects, byEmail, today) {
  const settings = await SystemSettings.findOne({ key: 'SYSTEM' }).lean();
  const rules = settings?.attendanceRules ?? DEFAULT_SETTINGS.attendanceRules;
  const working = (d) => !isWeekend(d, rules.weekendDays || ['Saturday', 'Sunday']) && !isHoliday(d, rules.holidays || []);
  const thisWeek = weekStartOf(today);
  const weeks = [-3, -2, -1, 0].map((n) => ({ offset: n, start: shiftDateKey(thisWeek, n * 7) }));
  const from = weeks[0].start;

  const absent = new Set((await AttendanceRecord.find({ date: { $gte: from, $lte: today }, status: 'Absent' }).select('employee date').lean())
    .map((r) => `${r.employee}|${r.date}`));
  for (const l of await LeaveRequest.find({ status: { $in: LEAVE_GRANTED_STATUSES } }).select('employee startDate endDate halfDay').lean()) {
    if (l.halfDay && l.halfDay !== 'None') continue;
    for (const d of eachDateBetween(l.startDate, l.endDate)) absent.add(`${l.employee}|${d}`);
  }

  // Active projects only; the assignment must cover the day.
  const active = projects.filter(({ doc }) => doc.status === 'Active');
  const assignments = await ProjectAssignment.find({ project: { $in: active.map(({ doc }) => doc._id) } }).lean();
  const projectById = new Map(active.map(({ doc }) => [String(doc._id), doc]));
  const pmName = (doc) => {
    const pm = [...byEmail.values()].find((e) => String(e._id) === String(doc.projectManager));
    return pm ? { by: nameOf(pm), byId: String(pm._id) } : null;
  };
  const superAdmin = byEmail.get('eleanor.vance@company.com');

  let created = 0;
  const employeesWithWork = [...new Set(assignments.map((a) => String(a.employee)))];
  for (const employeeId of employeesWithWork) {
    for (const week of weeks) {
      if (await Timesheet.findOne({ employee: employeeId, weekStart: week.start }).select('_id').lean()) continue;
      const days = eachDateBetween(week.start, shiftDateKey(week.start, 6)).filter((d) => d < today && working(d) && !absent.has(`${employeeId}|${d}`));
      const lines = [];
      for (const a of assignments.filter((x) => String(x.employee) === employeeId)) {
        const project = projectById.get(String(a.project));
        const end = a.endDate ?? project.endDate ?? '9999-12-31';
        const entries = days.filter((d) => d >= a.startDate && d <= end && d >= project.startDate)
          .map((d) => ({ date: d, hours: quarter((8 * a.allocationPercent) / 100), note: '' }));
        if (!entries.length) continue;
        // The manager approves; their own hours are approved by the Super Admin.
        const pm = pmName(project);
        const approver = pm && pm.byId !== employeeId ? pm : { by: nameOf(superAdmin), byId: String(superAdmin._id) };
        const submittedAt = new Date(`${shiftDateKey(week.start, 7)}T12:00:00+05:30`);
        let status = week.offset <= -2 ? 'Approved' : week.offset === -1 ? 'Submitted' : 'Draft';
        let comment = status === 'Approved' ? 'Matches the sprint plan.' : '';
        if (week.offset === -2 && byEmail.get('tomas.alvarez@company.com') && String(byEmail.get('tomas.alvarez@company.com')._id) === employeeId) {
          status = 'Rejected';
          comment = 'Please split integration and support hours by day before resubmitting.';
        }
        lines.push({
          id: crypto.randomUUID(), project: a.project, status, entries, totalHours: 0, note: '',
          submittedAt: status === 'Draft' ? null : submittedAt,
          decidedBy: ['Approved', 'Rejected'].includes(status) ? approver.by : null,
          decidedById: ['Approved', 'Rejected'].includes(status) ? approver.byId : null,
          decidedAt: ['Approved', 'Rejected'].includes(status) ? new Date(submittedAt.getTime() + 86_400_000) : null,
          decisionComment: comment,
        });
      }
      if (!lines.length) continue;
      await Timesheet.create({
        employee: employeeId, weekStart: week.start, weekEnd: shiftDateKey(week.start, 6), lines, totalHours: 0,
        trail: lines.map((l) => ({ action: 'seed', lineId: l.id, project: String(l.project), fromStatus: null, toStatus: l.status, note: '', by: 'Seed', byId: 'seed', at: new Date() })),
      });
      created += 1;
    }
  }
  return created;
}

/**
 * Draft invoices through the real drafting path, so the screens have content:
 * the oldest approved week of the T&M project (the next week stays unbilled),
 * the first completed milestone of the fixed-price project and last month's
 * retainer. Nothing is issued — that needs confirmed GST rates, a LUT and the
 * bank account, which the seed never invents.
 */
async function seedInvoiceDrafts(projects, today) {
  const byName = new Map(projects.map(({ seed, doc }) => [seed.name, doc]));
  const asUser = async (email) => {
    const user = await User.findOne({ email }).lean();
    if (!user) return null;
    return {
      user: { id: String(user._id), role: user.role, employeeId: user.employeeId ? String(user.employeeId) : null, name: user.name },
      actor: { name: user.name, id: String(user._id) },
    };
  };
  const thisWeek = weekStartOf(today);
  const plans = [
    { project: 'Narmada ERP Rollout', by: 'priya.nair@company.com', body: { source: 'Hours', periodFrom: shiftDateKey(thisWeek, -21), periodTo: shiftDateKey(thisWeek, -15) } },
    { project: 'Sahyadri Fleet Tracking Platform', by: 'priya.nair@company.com', body: { source: 'Milestones', pickFirstCompleted: true } },
    { project: 'Brightwater Data Pipeline Support', by: 'rachel.green@company.com', body: { source: 'Retainer', retainerPeriod: today.slice(0, 7) } },
  ];
  let created = 0;
  for (const plan of plans) {
    const project = byName.get(plan.project);
    if (!project || await Invoice.findOne({ project: project._id }).select('_id').lean()) continue;
    const who = await asUser(plan.by);
    if (!who) continue;
    const { pickFirstCompleted, ...body } = plan.body;
    if (pickFirstCompleted) {
      const fresh = await Project.findById(project._id).lean();
      const m = fresh?.milestones.find((x) => x.status === 'Completed' && !x.invoiceRef);
      if (!m) continue;
      body.milestoneIds = [m.id];
    }
    try {
      await createDraft(who.user, { projectId: String(project._id), manualLines: [], notes: '', ...body }, who.actor);
      created += 1;
    } catch (error) {
      logger.warn(`  invoices ........ no draft for ${plan.project}: ${error.message}`);
    }
  }
  return created;
}

export default { seedProjects, SEED_CLIENTS, SEED_PROJECTS };
