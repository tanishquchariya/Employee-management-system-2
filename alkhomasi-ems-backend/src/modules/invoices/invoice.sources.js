/**
 * What a project has to bill, and the claims an invoice makes on it.
 *
 *   Time & materials  approved timesheet days not claimed by another invoice,
 *                     × the billable assignment's rate on that day
 *   Fixed price       milestones in Completed status not on another invoice
 *   Retainer          months from the project start whose billing day has come,
 *                     one invoice per month
 *
 * Claims are made when the draft is created (so two drafts can never bill the
 * same day or milestone), locked when the invoice is issued, and released when
 * a draft is cancelled, a line removed, or a full credit note issued.
 */
import { Timesheet } from '../../models/timesheet.model.js';
import { ProjectAssignment } from '../../models/projectAssignment.model.js';
import { Invoice } from '../../models/invoice.model.js';
import { effectiveRate, resolvedMilestoneAmount } from '../projects/project.service.js';
import { todayKey, monthKeyOf, shiftMonthKey } from '../../utils/dates.js';
import { lineAmount, toMinor, fromMinor } from '../../engines/invoice.engine.js';

const round2 = (n) => Math.round(n * 100) / 100;
const nameOf = (e) => (e?.firstName ? `${e.firstName} ${e.lastName}` : '');
const opts = (session) => (session ? { session } : {});

/** Dates of a timesheet line already claimed by an invoice (draft or issued). */
export function claimedDates(line) {
  return new Set((line.billing ?? []).flatMap((b) => b.dates));
}

function coveringAssignment(assignments, employeeId, date, project) {
  return assignments.find((a) => String(a.employee?._id ?? a.employee) === employeeId
    && a.startDate <= date && (a.endDate ?? project.endDate ?? '9999-12-31') >= date);
}

/**
 * Approved, unclaimed hours on a project in [from, to], grouped per person and
 * rate. Hours outside a billable assignment are counted, not billed; a billable
 * person with no rate is listed in `missingRates`.
 */
export async function collectHours(project, { from = '0000-01-01', to = '9999-12-31', session = null } = {}) {
  const projectId = String(project._id);
  const [sheets, assignments] = await Promise.all([
    Timesheet.find({ projects: project._id }, null, opts(session)).populate('employee', 'firstName lastName employeeCode designation'),
    ProjectAssignment.find({ project: project._id }, null, opts(session)).lean(),
  ]);
  const groups = new Map();
  const missing = new Map();
  let nonBillableHours = 0;
  let pendingHours = 0;
  for (const sheet of sheets) {
    const employee = sheet.employee;
    const employeeId = String(employee?._id ?? employee);
    for (const line of sheet.lines) {
      if (String(line.project) !== projectId) continue;
      if (line.status === 'Submitted') pendingHours += line.entries.filter((e) => e.date >= from && e.date <= to).reduce((s, e) => s + e.hours, 0);
      if (line.status !== 'Approved') continue;
      const claimed = claimedDates(line);
      for (const entry of line.entries) {
        if (entry.hours <= 0 || entry.date < from || entry.date > to || claimed.has(entry.date)) continue;
        const assignment = coveringAssignment(assignments, employeeId, entry.date, project);
        if (!assignment || !assignment.billable) { nonBillableHours += entry.hours; continue; }
        const { rate, source } = effectiveRate(assignment, project, employee?.designation);
        if (!rate) {
          const m = missing.get(employeeId) ?? { employeeId, employeeName: nameOf(employee), employeeCode: employee?.employeeCode ?? '', hours: 0 };
          m.hours += entry.hours;
          missing.set(employeeId, m);
          continue;
        }
        const key = `${employeeId}|${rate}`;
        const g = groups.get(key) ?? {
          employeeId, employeeName: nameOf(employee), employeeCode: employee?.employeeCode ?? '', designation: employee?.designation ?? '',
          rate, rateSource: source, hours: 0, firstDate: entry.date, lastDate: entry.date, sources: new Map(),
        };
        g.hours += entry.hours;
        if (entry.date < g.firstDate) g.firstDate = entry.date;
        if (entry.date > g.lastDate) g.lastDate = entry.date;
        const sourceKey = `${sheet._id}|${line.id}`;
        const src = g.sources.get(sourceKey) ?? { timesheetId: sheet._id, lineId: line.id, weekStart: sheet.weekStart, dates: [], hours: 0 };
        src.dates.push(entry.date);
        src.hours += entry.hours;
        g.sources.set(sourceKey, src);
        groups.set(key, g);
      }
    }
  }
  return {
    sheets,
    groups: [...groups.values()]
      .map((g) => ({ ...g, hours: round2(g.hours), sources: [...g.sources.values()].map((s) => ({ ...s, hours: round2(s.hours), dates: s.dates.sort() })) }))
      .sort((a, b) => a.employeeName.localeCompare(b.employeeName) || a.rate - b.rate),
    missingRates: [...missing.values()].map((m) => ({ ...m, hours: round2(m.hours) })),
    nonBillableHours: round2(nonBillableHours),
    pendingHours: round2(pendingHours),
  };
}

/** Marks the claimed days Reserved for this invoice on the loaded timesheet documents. */
export function reserveHours(sheets, sources, invoiceId) {
  const byId = new Map(sheets.map((s) => [String(s._id), s]));
  const touched = new Set();
  for (const src of sources) {
    const sheet = byId.get(String(src.timesheetId));
    const line = sheet?.lines.find((l) => l.id === src.lineId);
    if (!line) throw new Error('A claimed timesheet line disappeared while drafting.');
    const taken = claimedDates(line);
    if (src.dates.some((d) => taken.has(d))) throw Object.assign(new Error('hours already claimed'), { code: 'HOURS_CLAIMED' });
    line.billing.push({ invoiceId, invoiceNumber: null, state: 'Reserved', dates: src.dates, hours: src.hours });
    touched.add(sheet);
  }
  return [...touched];
}

/** Timesheets referenced by these invoice lines, loaded for update. */
async function sheetsFor(lines, session) {
  const ids = [...new Set(lines.flatMap((l) => (l.hoursSources ?? []).map((s) => String(s.timesheetId))))];
  if (!ids.length) return [];
  return Timesheet.find({ _id: { $in: ids } }, null, opts(session));
}

/** Drops this invoice's claims from the given lines' timesheets (draft or issued claims). */
export async function releaseHours(invoiceId, lines, session) {
  const sheets = await sheetsFor(lines, session);
  for (const sheet of sheets) {
    for (const line of sheet.lines) {
      const mine = line.billing.filter((b) => String(b.invoiceId) === String(invoiceId));
      if (!mine.length) continue;
      const lineIds = new Set(lines.flatMap((l) => (l.hoursSources ?? []).filter((s) => String(s.timesheetId) === String(sheet._id)).map((s) => s.lineId)));
      if (!lineIds.has(line.id)) continue;
      const invoicedBack = mine.filter((b) => b.state === 'Invoiced').reduce((s, b) => s + b.hours, 0);
      line.billing = line.billing.filter((b) => String(b.invoiceId) !== String(invoiceId));
      line.invoicedHours = Math.max(0, round2((line.invoicedHours ?? 0) - invoicedBack));
      line.invoiceRef = [...line.billing].reverse().find((b) => b.state === 'Invoiced')?.invoiceNumber ?? null;
    }
  }
  return sheets;
}

/** Turns this invoice's reservations into invoiced hours under its number. */
export async function lockHours(invoiceId, number, lines, session) {
  const sheets = await sheetsFor(lines, session);
  for (const sheet of sheets) {
    for (const line of sheet.lines) {
      for (const b of line.billing) {
        if (String(b.invoiceId) !== String(invoiceId) || b.state !== 'Reserved') continue;
        b.state = 'Invoiced';
        b.invoiceNumber = number;
        line.invoicedHours = round2((line.invoicedHours ?? 0) + b.hours);
        line.invoiceRef = number;
      }
    }
  }
  return sheets;
}

/** Completed milestones not on any invoice, with their resolved amounts. */
export function billableMilestones(project) {
  return (project.milestones ?? [])
    .filter((m) => m.status === 'Completed' && !m.invoiceRef)
    .map((m) => ({ ...(m.toObject ? m.toObject() : m), resolvedAmount: resolvedMilestoneAmount(m, project.contractValue) }));
}

/** Retainer months whose billing day has come, with the invoice already holding each one. */
export async function retainerPeriods(project, { today = todayKey(), session = null } = {}) {
  if (project.billingModel !== 'Retainer' || !project.retainer) return [];
  const first = monthKeyOf(project.startDate);
  const lastByEnd = project.endDate ? monthKeyOf(project.endDate) : null;
  const held = await Invoice.find({ project: project._id, retainerKey: { $ne: null } }, null, opts(session)).select('retainerPeriod number status').lean();
  const heldBy = new Map(held.map((i) => [i.retainerPeriod, i]));
  const out = [];
  for (let period = first; ; period = shiftMonthKey(period, 1)) {
    if (lastByEnd && period > lastByEnd) break;
    const billingDate = `${period}-${String(project.retainer.billingDay).padStart(2, '0')}`;
    if (billingDate > today) break;
    const holder = heldBy.get(period);
    out.push({
      period, billingDate, amount: project.retainer.monthlyAmount,
      invoiced: Boolean(holder), invoiceNumber: holder?.number ?? null, invoiceStatus: holder?.status ?? null,
    });
    if (out.length > 600) break;
  }
  return out.reverse();
}

/** Everything the project has to bill, for the wizard, the project tab and the PM dashboard. */
export async function unbilled(project, { today = todayKey() } = {}) {
  const out = { projectId: String(project._id), billingModel: project.billingModel, currency: project.currency, sacCode: project.sacCode ?? null };
  if (project.billingModel === 'TimeAndMaterials') {
    const hours = await collectHours(project, { to: today });
    // Each person's amount is rounded exactly as the draft's line will be, so the preview and the draft agree to the paisa.
    const people = hours.groups.map(({ sources, ...g }) => ({ ...g, amount: lineAmount(g.hours, g.rate, project.currency), weeks: sources.length }));
    out.hours = {
      people,
      missingRates: hours.missingRates,
      nonBillableHours: hours.nonBillableHours,
      pendingApprovalHours: hours.pendingHours,
      totalHours: round2(hours.groups.reduce((s, g) => s + g.hours, 0) + hours.missingRates.reduce((s, m) => s + m.hours, 0)),
      // The value is known only when every billable hour has a rate.
      totalValue: hours.missingRates.length ? null : fromMinor(people.reduce((s, g) => s + toMinor(g.amount), 0)),
      firstDate: hours.groups.reduce((m, g) => (!m || g.firstDate < m ? g.firstDate : m), null),
      lastDate: hours.groups.reduce((m, g) => (!m || g.lastDate > m ? g.lastDate : m), null),
    };
  }
  if (project.billingModel === 'FixedPrice') {
    out.milestones = billableMilestones(project).map((m) => ({ id: m.id, name: m.name, completedOn: m.completedOn, amount: m.resolvedAmount, percentage: m.percentage ?? null }));
    out.milestonesValue = out.milestones.some((m) => m.amount === null) ? null : fromMinor(out.milestones.reduce((s, m) => s + toMinor(m.amount), 0));
  }
  if (project.billingModel === 'Retainer') {
    out.retainerPeriods = await retainerPeriods(project, { today });
  }
  return out;
}

export default { claimedDates, collectHours, reserveHours, releaseHours, lockHours, billableMilestones, retainerPeriods, unbilled };
