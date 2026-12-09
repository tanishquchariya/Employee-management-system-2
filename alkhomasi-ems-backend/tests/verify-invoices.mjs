/**
 * Invoicing: the engine's arithmetic, the gate, the workflow, credit notes,
 * payments, permissions, numbering, audit rows and migration 017 — each rule
 * asserted against the real app on the in-memory store.
 *
 *   NODE_ENV=test node tests/verify-invoices.mjs
 *
 * Concurrency (gap-free numbers, hours billed once) and the receivables
 * values on a real replica set are in verify-realdb.mjs.
 */
import '../src/models/index.js';
import { installMemoryDatabase } from './helpers/memory-db.mjs';

installMemoryDatabase();

const { createApp } = await import('../src/app.js');
const { setupAndLoadDemo: runSeed } = await import('../src/seed/seed.js');
const {
  Employee, AuditLog, Project, ProjectAssignment, Timesheet, Invoice, CreditNote, Counter, SystemSettings, Client,
} = await import('../src/models/index.js');
const { PERMISSIONS, DEFAULT_ROLE_PERMISSIONS, ROLES, PERMISSION_CATALOG } = await import('../src/config/permissions.js');
const engine = await import('../src/engines/invoice.engine.js');
const { amountInWordsIn } = await import('../src/utils/amountInWords.js');
const { placeOfSupplyFor } = await import('../src/modules/invoices/invoice.service.js');
const { gstinCheckDigit } = await import('../src/config/billing.reference.js');
const { GST_RATES, SAC_DESCRIPTIONS } = await import('../src/config/gst.india.js');
const { invalidateSettingsCache } = await import('../src/modules/settings/settings.service.js');
const { weekStartOf } = await import('../src/modules/timesheets/timesheet.service.js');
const dates = await import('../src/utils/dates.js');
const gstScript = await import('../scripts/gst-sign-off.mjs');
const mail = await import('../src/services/mail.service.js');
const { env } = await import('../src/config/env.js');

let passed = 0;
let failed = 0;
const failures = [];
function record(name, ok, detail = '') {
  if (ok) { passed += 1; console.log(`  PASS  ${name}`); }
  else { failed += 1; failures.push(`${name} — ${detail}`); console.log(`  FAIL  ${name}\n        ${detail}`); }
}
const section = (t) => console.log(`\n=== ${t} ===`);
const show = (v) => JSON.stringify(v)?.slice(0, 600);
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.0001;

/* ================================================================ */
section('Engine: tax split, rounding, credit notes');
const rate18 = () => 18;
let calc = engine.computeInvoice({ lines: [{ id: 'a', amount: 100000, sacCode: '998314' }], regime: 'IntraState', rateFor: rate18 });
record('Intra-state: CGST and SGST are half the rate each', calc.totals.cgst === 9000 && calc.totals.sgst === 9000 && calc.totals.igst === 0 && calc.totals.total === 118000, show(calc.totals));
calc = engine.computeInvoice({ lines: [{ id: 'a', amount: 100000, sacCode: '998314' }], regime: 'InterState', rateFor: rate18 });
record('Inter-state: IGST at the full rate', calc.totals.igst === 18000 && calc.totals.cgst === 0 && calc.totals.total === 118000, show(calc.totals));
calc = engine.computeInvoice({ lines: [{ id: 'a', amount: 8500, sacCode: '998313' }], regime: 'Export', rateFor: () => null, currency: 'USD' });
record('Export under LUT is zero-rated and keeps cents (no rate needed)', calc.taxComplete && calc.totals.totalTax === 0 && calc.totals.total === 8500 && calc.totals.roundOff === 0, show(calc.totals));
record('Line amount rounds to the paise (1.005 → 1.01)', engine.lineAmount(1, 1.005) === 1.01 && engine.lineAmount(38.5, 2400) === 92400 && engine.lineAmount(0.333, 1000) === 333);
calc = engine.computeInvoice({
  lines: [{ id: 'a', amount: 100.55, sacCode: '998314' }, { id: 'b', amount: 33.33, sacCode: '998314' }, { id: 'c', amount: 0.05, sacCode: '998314' }],
  regime: 'IntraState', rateFor: rate18,
});
// Per line: 100.55 × 9% = 9.0495 → 9.05; 33.33 × 9% = 2.9997 → 3.00; 0.05 × 9% = 0.0045 → 0.00.
record('Multi-line: tax rounded per head per line, totals are the sums', calc.lines[0].cgst === 9.05 && calc.lines[1].cgst === 3 && calc.lines[2].cgst === 0
  && calc.totals.cgst === 12.05 && calc.totals.sgst === 12.05 && near(calc.totals.taxable, 133.93), show(calc));
record('INR total rounds to the rupee with an explicit round-off', near(calc.totals.roundOff, -0.03) && calc.totals.total === 158 && near(calc.totals.taxable + calc.totals.totalTax + calc.totals.roundOff, calc.totals.total), show(calc.totals));
calc = engine.computeInvoice({ lines: [{ id: 'a', amount: 1000, sacCode: '998314' }, { id: 'b', amount: 1000, sacCode: '998399' }], regime: 'IntraState', rateFor: (s) => (s === '998314' ? 18 : null) });
record('A line without a confirmed rate leaves tax and total unknown (never guessed)', !calc.taxComplete && calc.totals.total === null && calc.totals.cgst === null
  && calc.lines[1].taxBlocked?.includes('998399') && calc.totals.taxable === 2000, show(calc));
record('Place of supply unknown → no regime, tax blocked', engine.taxRegimeFor({ clientType: 'Domestic', supplierStateCode: '23', placeOfSupplyStateCode: null }) === null
  && engine.taxRegimeFor({ clientType: 'Domestic', supplierStateCode: '23', placeOfSupplyStateCode: '23' }) === 'IntraState'
  && engine.taxRegimeFor({ clientType: 'Domestic', supplierStateCode: '23', placeOfSupplyStateCode: '27' }) === 'InterState'
  && engine.taxRegimeFor({ clientType: 'Export', supplierStateCode: '23', placeOfSupplyStateCode: null }) === 'Export');

const issuedLines = engine.computeInvoice({ lines: [{ id: 'a', amount: 92400, sacCode: '998314' }, { id: 'b', amount: 33333.33, sacCode: '998314' }], regime: 'IntraState', rateFor: rate18 });
const invLines = issuedLines.lines.map((l) => ({ ...l, description: l.id, credited: {} }));
let cn = engine.computeCreditNote({ invoiceLines: invLines, invoiceTotals: issuedLines.totals, type: 'Partial', credits: [{ lineId: 'a', amount: 46200 }] });
record('Partial credit note reverses GST in proportion', cn.lines[0].cgst === 4158 && cn.lines[0].sgst === 4158 && cn.totals.total === 54516 && !cn.problems.length, show(cn));
cn = engine.computeCreditNote({ invoiceLines: invLines, invoiceTotals: issuedLines.totals, type: 'Partial', credits: [{ lineId: 'a', amount: 92400.01 }] });
record('A credit above the line\'s remaining value is refused', cn.problems.some((p) => /left to credit/.test(p)));
cn = engine.computeCreditNote({ invoiceLines: invLines, invoiceTotals: issuedLines.totals, type: 'Full' });
record('Full credit note nets the invoice to zero exactly (tax and round-off)', cn.totals.total === issuedLines.totals.total && cn.totals.cgst === issuedLines.totals.cgst && near(cn.totals.roundOff, issuedLines.totals.roundOff), `${cn.totals.total} vs ${issuedLines.totals.total}`);
const afterPartial = invLines.map((l) => (l.id === 'a' ? { ...l, credited: { taxable: 46200, cgst: 4158, sgst: 4158, igst: 0 } } : l));
cn = engine.computeCreditNote({ invoiceLines: afterPartial, invoiceTotals: issuedLines.totals, creditedRoundOff: 0, type: 'Full' });
record('Full after partial credits exactly the remainder', near(cn.totals.total + 54516, issuedLines.totals.total), `${cn.totals.total} + 54516 vs ${issuedLines.totals.total}`);
record('INR equivalent rounds to paise', engine.toInr(8500, 83.2575) === 707688.75 && engine.toInr(null, 83) === null && engine.toInr(10, null) === null);

{
  const { resolvedMilestoneAmount } = await import('../src/modules/projects/project.service.js');
  // 1% of 100.50 is 1.005: half a paisa rounds up, never down through float noise (Math.round(1.005*100)/100 is 1).
  record('Milestone percentage amounts round half a paisa up', resolvedMilestoneAmount({ amount: null, percentage: 1 }, 100.5) === 1.01
    && resolvedMilestoneAmount({ amount: null, percentage: 33.33 }, 100000.1) === 33330.03, String(resolvedMilestoneAmount({ amount: null, percentage: 1 }, 100.5)));
}

section('Numbering and financial year (IST)');
record('31 March belongs to the closing year, 1 April opens the next', engine.financialYearOf('2027-03-31') === '2026-27' && engine.financialYearOf('2027-04-01') === '2027-28' && engine.financialYearOf('2026-10-07') === '2026-27');
record('Numbers read AK/26-27/0001 and restart per year', engine.formatDocumentNumber('AK', '2026-27', 1) === 'AK/26-27/0001'
  && engine.formatDocumentNumber('AK', '2027-28', 1) === 'AK/27-28/0001' && engine.formatDocumentNumber('AK/CN', '2026-27', 12) === 'AK/CN/26-27/0012');
record('Prefixes are checked so a number never exceeds 16 characters', engine.prefixProblem('AK') === null && engine.prefixProblem('AK/CN') === null
  && /16/.test(engine.prefixProblem('ALKHOMASI') ?? '') && /capital letters/.test(engine.prefixProblem('ak') ?? '') && engine.formatDocumentNumber('AK/CN', '2026-27', 9999).length === 16);
record('Age buckets have no gap', [0, 30, 31, 60, 61, 90, 91, 400].map(engine.ageingBucket).join() === '0-30,0-30,31-60,31-60,61-90,61-90,90+,90+');
record('Amount in words in the invoice currency', amountInWordsIn(118000, 'INR') === 'Rupees One Lakh Eighteen Thousand Only'
  && amountInWordsIn(8500.25, 'USD') === 'US Dollars Eight Thousand Five Hundred and Twenty Five Cents Only');

section('GST configuration ships unconfirmed');
record('GST block is confirmed:false with null rates', GST_RATES.confirmed === false && Object.values(GST_RATES.rates).every((r) => r === null)
  && Object.keys(GST_RATES.rates).length === Object.keys(SAC_DESCRIPTIONS).length);
let parsed = gstScript.parseRates(['--rate', '998314=18']);
record('Sign-off script refuses a partial table', parsed.problems.some((p) => /998313/.test(p)), show(parsed.problems));
parsed = gstScript.parseRates(Object.keys(SAC_DESCRIPTIONS).flatMap((s) => ['--rate', `${s}=18`]).concat(['--rate', '998314=abc']));
record('…and a non-numeric or repeated rate', parsed.problems.some((p) => /998314/.test(p)), show(parsed.problems));

/* ================================================================ */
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
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsedBody = null;
  try { parsedBody = text ? JSON.parse(text) : null; } catch { parsedBody = text; }
  return { status: res.status, body: parsedBody };
}
const login = async (email) => (await call('POST', '/auth/login', null, { email, password: 'Password@123' })).body?.data?.accessToken;

const SUPER = await login('eleanor.vance@company.com');
const HR = await login('marcus.sterling@company.com');
const PAY = await login('rachel.green@company.com');
const TL = await login('lucas.moreno@company.com');
const EMP = await login('david.kim@company.com');
const GUEST = await login('alex.rivera@guest.com');
const PM = await login('priya.nair@company.com');

const today = dates.todayKey();
const fy = engine.financialYearOf(today);
const fyShort = `${fy.slice(2, 4)}-${fy.slice(5)}`;
const thisWeek = weekStartOf(today);
const W3 = { from: dates.shiftDateKey(thisWeek, -21), to: dates.shiftDateKey(thisWeek, -15) };
const W2 = { from: dates.shiftDateKey(thisWeek, -14), to: dates.shiftDateKey(thisWeek, -8) };
const projectByName = async (name) => Project.findOne({ name }).lean();
const P1 = await projectByName('Narmada ERP Rollout');
const P2 = await projectByName('Sahyadri Fleet Tracking Platform');
const P3 = await projectByName('Brightwater Data Pipeline Support');
const P5 = await projectByName('Narmada HR Portal Phase 1');
const david = await Employee.findOne({ email: 'david.kim@company.com' }).lean();

/* ================================================================ */
section('Permissions');
const holds = (role, key) => (DEFAULT_ROLE_PERMISSIONS[role] ?? []).includes(key);
const BILLING = ['invoices.view', 'invoices.view_own', 'invoices.draft', 'invoices.approve', 'invoices.record_payment', 'credit_notes.issue'];
record('Every invoicing key is in the catalogue under Billing', BILLING.every((k) => PERMISSION_CATALOG.some((c) => c.key === k && c.category === 'Billing')));
record('Finance drafts, approves, records payments and raises credit notes', [PERMISSIONS.INVOICES_VIEW, PERMISSIONS.INVOICES_DRAFT, PERMISSIONS.INVOICES_APPROVE,
  PERMISSIONS.INVOICES_RECORD_PAYMENT, PERMISSIONS.CREDIT_NOTES_ISSUE].every((k) => holds(ROLES.PAYROLL_MANAGER, k)));
record('PM drafts and reads own-project invoices only; cannot approve or record payments', holds(ROLES.PROJECT_MANAGER, PERMISSIONS.INVOICES_DRAFT)
  && holds(ROLES.PROJECT_MANAGER, PERMISSIONS.INVOICES_VIEW_OWN) && !holds(ROLES.PROJECT_MANAGER, PERMISSIONS.INVOICES_VIEW)
  && !holds(ROLES.PROJECT_MANAGER, PERMISSIONS.INVOICES_APPROVE) && !holds(ROLES.PROJECT_MANAGER, PERMISSIONS.INVOICES_RECORD_PAYMENT));
record('HR Admin reads invoices only', holds(ROLES.HR_ADMIN, PERMISSIONS.INVOICES_VIEW) && !holds(ROLES.HR_ADMIN, PERMISSIONS.INVOICES_DRAFT));
record('Employee, Guest, Team Lead, Department Manager and HR Executive hold none',
  [ROLES.EMPLOYEE, ROLES.GUEST, ROLES.TEAM_LEAD, ROLES.DEPARTMENT_MANAGER, ROLES.HR_EXECUTIVE].every((role) => BILLING.every((k) => !holds(role, k))));
for (const [who, token] of [['Employee', EMP], ['Guest', GUEST], ['Team Lead', TL]]) {
  const r = await call('GET', '/invoices', token);
  record(`${who} cannot read invoices`, r.status === 403, `${r.status}`);
}

section('Seeded drafts and the fresh-install gate');
let r = await call('GET', '/invoices?limit=200', PAY);
const seeded = r.body?.data ?? [];
record('Seed writes three drafts and issues nothing', r.status === 200 && seeded.length === 3 && seeded.every((i) => i.status === 'Draft' && i.number === null), show(seeded.map((i) => [i.projectCode, i.status])));
const seededTm = seeded.find((i) => i.projectId === String(P1._id));
const seededMs = seeded.find((i) => i.projectId === String(P2._id));
const seededRet = seeded.find((i) => i.projectId === String(P3._id));
r = await call('GET', `/invoices/${seededTm.id}`, PAY);
const tmDetail = r.body?.data;
record('T&M draft lines snapshot the rate and show the basis', tmDetail?.lines?.length > 0 && tmDetail.lines.every((l) => l.kind === 'Hours' && /h × ₹/.test(l.basis) && l.rate > 0), show(tmDetail?.lines?.[0]));
record('…tax is "rate not confirmed", total unknown, and the gate lists GST, GSTIN and bank',
  tmDetail.taxComplete === false && tmDetail.totals.total === null && tmDetail.lines.every((l) => /not confirmed/.test(l.taxBlocked ?? ''))
  && ['GST rates are not signed off', 'GSTIN is not set', 'bank account number'].every((s) => tmDetail.issueBlockers.some((b) => b.message.includes(s))), show(tmDetail?.issueBlockers));
r = await call('GET', '/invoices/config', PAY);
record('Config status: GST unconfirmed, prefix AK, LUT and bank blank', r.status === 200 && r.body.data.gst.confirmed === false && r.body.data.prefixes.invoicePrefix === 'AK'
  && r.body.data.lut.arn === null && r.body.data.bank.problems.length === 4, show(r.body?.data));
const settingsDoc = await SystemSettings.findOne({ key: 'SYSTEM' }).lean();
record('Seeded invoicing settings: prefix AK, credit notes AK/CN, LUT and bank empty', settingsDoc.invoicing.invoicePrefix === 'AK' && settingsDoc.invoicing.creditNotePrefix === 'AK/CN'
  && !settingsDoc.invoicing.lutArn && !settingsDoc.invoicing.bankAccountNumber && !settingsDoc.invoicing.bankIfsc);

section('Scope');
r = await call('GET', '/invoices?limit=200', PM);
record('PM sees invoices of own projects only', r.status === 200 && r.body.data.length === 2 && r.body.data.every((i) => [String(P1._id), String(P2._id)].includes(i.projectId)), show(r.body?.data?.map((i) => i.projectCode)));
r = await call('GET', `/invoices/${seededRet.id}`, PM);
record('…and is refused another project\'s invoice', r.status === 403, `${r.status}`);
r = await call('GET', '/invoices?limit=200', HR);
record('HR Admin reads every invoice', r.status === 200 && r.body.data.length === 3);
r = await call('POST', '/invoices/draft', HR, { projectId: String(P1._id), source: 'Hours', periodFrom: W2.from, periodTo: W2.to });
record('HR Admin cannot draft', r.status === 403, `${r.status}`);
r = await call('POST', '/invoices/draft', PM, { projectId: String(P3._id), source: 'Retainer', retainerPeriod: dates.shiftMonthKey(today.slice(0, 7), -1) });
record('PM cannot draft for a project someone else manages', r.status === 403, `${r.status}`);
r = await call('GET', `/invoices/unbilled?projectId=${P1._id}`, PM);
record('Unbilled view lists approved hours of the next week by person with value', r.status === 200 && r.body.data.hours.totalHours > 0 && r.body.data.hours.people.every((p) => p.rate > 0 && p.amount > 0), show(r.body?.data?.hours));

section('Drafting time and materials');
const tmAssignment = await ProjectAssignment.findOne({ project: P1._id, employee: david._id }).lean();
await ProjectAssignment.updateOne({ _id: tmAssignment._id }, { $set: { billingRate: null } });
await Project.updateOne({ _id: P1._id }, { $set: { defaultRates: [] } });
r = await call('POST', '/invoices/draft', PM, { projectId: String(P1._id), source: 'Hours', periodFrom: W2.from, periodTo: W2.to });
record('Approved hours without a billing rate are refused, naming the people', r.status === 422 && /David Kim/.test(r.body?.message) && /no billing rate/.test(r.body?.message), r.body?.message);
await ProjectAssignment.updateOne({ _id: tmAssignment._id }, { $set: { billingRate: tmAssignment.billingRate } });
await Project.updateOne({ _id: P1._id }, { $set: { defaultRates: P1.defaultRates } });
r = await call('POST', '/invoices/draft', PM, { projectId: String(P1._id), source: 'Hours', periodFrom: W2.from, periodTo: dates.shiftDateKey(today, 1) });
record('A period ending in the future is refused', r.status === 422 && /future/.test(r.body?.message), r.body?.message);
r = await call('POST', '/invoices/draft', PM, { projectId: String(P1._id), source: 'Hours', periodFrom: W2.from, periodTo: W2.to });
const tm = r.body?.data;
record('PM drafts a T&M invoice from approved hours', r.status === 201 && tm.status === 'Draft' && tm.lines.length > 0 && tm.kind === 'TaxInvoice' && tm.supplyType === 'B2B', `${r.status} ${r.body?.message}`);
const davidLine = tm.lines.find((l) => l.employeeName === 'David Kim');
const davidSheet = await Timesheet.findOne({ employee: david._id, weekStart: W2.from }).lean();
const davidTsLine = davidSheet.lines.find((l) => String(l.project) === String(P1._id));
record('Rate is snapshotted on the line: hours × assignment rate', davidLine && davidLine.quantity === davidTsLine.totalHours && davidLine.amount === engine.lineAmount(davidLine.quantity, davidLine.rate),
  show(davidLine));
record('The claimed days are reserved on the timesheet for this draft', davidTsLine.billing.length === 1 && davidTsLine.billing[0].state === 'Reserved' && String(davidTsLine.billing[0].invoiceId) === tm.id);
r = await call('POST', `/timesheets/${davidSheet._id}/lines/${davidTsLine.id}/reopen`, PM, { reason: 'Client asked for a split' });
record('Hours on a draft invoice cannot be reopened', r.status === 409 && /draft invoice/.test(r.body?.message), r.body?.message);
r = await call('GET', `/timesheets/approvals?status=Approved&projectId=${P1._id}`, PM);
const reservedRow = r.body?.data?.find((x) => x.lineId === davidTsLine.id);
record('…and the approvals list says how many hours a draft holds', r.status === 200 && reservedRow?.reservedHours === davidTsLine.totalHours && reservedRow.invoicedHours === 0, show(reservedRow));
r = await call('POST', '/invoices/draft', PAY, { projectId: String(P1._id), source: 'Hours', periodFrom: W2.from, periodTo: W2.to });
record('The same hours cannot be drafted twice', r.status === 422 && /no approved, unbilled hours/.test(r.body?.message), r.body?.message);
r = await call('POST', '/invoices/draft', PM, { projectId: String(P1._id), source: 'Milestones', milestoneIds: ['x'] });
record('The source must match the billing model', r.status === 422 && /TimeAndMaterials/.test(r.body?.message), r.body?.message);
r = await call('POST', `/invoices/${tm.id}/lines`, PM, { description: 'Travel to Indore for go-live', sacCode: '998314', quantity: 1, unit: 'trip', rate: 4500 });
record('A manual line needs a reason', r.status === 422, `${r.status}`);
r = await call('POST', `/invoices/${tm.id}/lines`, PM, { description: 'On-site go-live support day', sacCode: '998314', quantity: 1, unit: 'day', rate: 15000, reason: 'Agreed in the change request of last month' });
const manualLineId = r.body?.data?.lines?.find((l) => l.kind === 'Manual')?.id;
record('Manual line added to the draft with its reason', r.status === 201 && r.body.data.lines.some((l) => l.kind === 'Manual' && l.manualReason && l.amount === 15000));
r = await call('PUT', `/invoices/${tm.id}/lines/${davidLine.id}`, PM, { rate: 1 });
record('A source line\'s rate cannot be edited', r.status === 422 && /comes from its source/.test(r.body?.message), r.body?.message);
r = await call('DELETE', `/invoices/${tm.id}/lines/${manualLineId}`, PM, { reason: 'Covered by the retainer instead' });
record('A line can be removed from a draft with a reason', r.status === 200 && !r.body.data.lines.some((l) => l.kind === 'Manual'));

section('Approval and the issue gate');
r = await call('POST', `/invoices/${tm.id}/submit`, PM, {});
record('PM submits for approval', r.status === 200 && r.body.data.status === 'PendingApproval');
r = await call('PUT', `/invoices/${tm.id}/lines/${davidLine.id}`, PM, { description: 'Changed after submit' });
record('Lines cannot change once submitted', r.status === 409, `${r.status}`);
r = await call('POST', `/invoices/${tm.id}/approve`, PM, {});
record('PM cannot approve', r.status === 403);
r = await call('POST', `/invoices/${tm.id}/approve`, PAY, { note: 'Hours match the approved timesheets.' });
record('Finance (a different user) approves', r.status === 200 && r.body.data.status === 'Approved');
r = await call('POST', `/invoices/${tm.id}/issue`, PAY, {});
record('Issue is refused on a fresh install, listing what is missing', r.status === 422 && r.body?.code === 'INVOICE_NOT_ISSUABLE'
  && ['GST rates are not signed off', 'GSTIN is not set', 'account name', 'IFSC'].every((s) => r.body.errors.some((e) => e.message.includes(s))), show(r.body));
record('…in plain words ("The remittance bank name is not set", never "bank bank")', r.body.errors.some((e) => e.message === 'The remittance bank name is not set (Settings › Invoicing).')
  && !r.body.errors.some((e) => /bank bank/.test(e.message)), show(r.body?.errors));
const counter = await Counter.findOne({ prefix: `INV-${fy}` }).lean();
const stillApproved = await Invoice.findById(tm.id).lean();
record('…and consumes no number', (counter?.seq ?? 0) === 0 && stillApproved.status === 'Approved' && stillApproved.number === null, show(counter));

// Self-approval: finance drafts a manual invoice and may not approve or issue it.
r = await call('POST', '/invoices/draft', PAY, {
  projectId: String(P5._id), source: 'Manual',
  manualLines: [{ description: 'Post-go-live warranty support, 20 hours', sacCode: '998314', quantity: 20, unit: 'hours', rate: 2200, reason: 'Support outside the fixed-price scope, agreed by email' }],
});
const manualInv = r.body?.data;
record('Finance drafts a manual invoice on a completed project', r.status === 201 && manualInv.lines[0].amount === 44000, `${r.status} ${r.body?.message}`);
await call('POST', `/invoices/${manualInv.id}/submit`, PAY, {});
r = await call('POST', `/invoices/${manualInv.id}/approve`, PAY, {});
record('Self-approval is refused', r.status === 403 && /another member of finance/.test(r.body?.message), r.body?.message);
r = await call('POST', `/invoices/${manualInv.id}/approve`, SUPER, {});
record('Another finance user approves it', r.status === 200 && r.body.data.status === 'Approved');
r = await call('POST', `/invoices/${manualInv.id}/issue`, PAY, {});
record('The drafter cannot issue it either', r.status === 403);

section('Finance configures GST, GSTIN and the bank account');
const signed = await gstScript.signOff({
  rates: Object.fromEntries(Object.keys(SAC_DESCRIPTIONS).map((s) => [s, 18])), source: 'Notification No. 11/2017-Central Tax (Rate), as amended — test sign-off', by: 'Test Finance',
});
record('GST sign-off is recorded with its source and audited', signed.recorded && await AuditLog.exists({ action: 'invoicing.gst_sign_off' }));
const orgGstin = `23AAKCA4321B1Z${gstinCheckDigit('23AAKCA4321B1Z')}`;
await SystemSettings.updateOne({ key: 'SYSTEM' }, { $set: { organization: { ...settingsDoc.organization, gstin: orgGstin } } });
await invalidateSettingsCache();
const invoicingBody = {
  ...settingsDoc.invoicing, bankAccountName: 'AL KHOMASI SOFTWARE PRIVATE LIMITED', bankName: 'Test Bank', bankAccountNumber: '123456789012',
  bankIfsc: 'TEST0001234', bankBranch: 'Gwalior', bankSwift: '', lutArn: '', lutValidFrom: '', lutValidTo: '',
};
delete invoicingBody._id;
r = await call('PUT', '/settings/invoicing', SUPER, { ...invoicingBody, invoicePrefix: 'ALKHOMASI' });
record('Settings refuse a prefix that would make numbers longer than 16', r.status === 422 && /16/.test(JSON.stringify(r.body)), `${r.status}`);
r = await call('PUT', '/settings/invoicing', SUPER, { ...invoicingBody, bankIfsc: 'BAD' });
record('Settings refuse a malformed IFSC', r.status === 422);
r = await call('PUT', '/settings/invoicing', SUPER, invoicingBody);
record('Bank details saved through Settings › Invoicing', r.status === 200, `${r.status} ${show(r.body)}`);
r = await call('GET', '/invoices/config', PAY);
record('Config status now shows GST confirmed by the sign-off', r.body.data.gst.confirmed === true && r.body.data.gst.signedOffBy === 'Test Finance' && r.body.data.bank.problems.length === 0);

section('Issue');
r = await call('POST', `/invoices/${tm.id}/issue`, PAY, {});
const issuedTm = r.body?.data;
record(`Issue assigns AK/${fyShort}/0001`, r.status === 200 && issuedTm.number === `AK/${fyShort}/0001` && issuedTm.status === 'Issued', `${r.status} ${r.body?.message}`);
record('Narmada (Madhya Pradesh) is intra-state: CGST + SGST at 9% each', issuedTm.taxRegime === 'IntraState' && issuedTm.placeOfSupply.stateCode === '23'
  && issuedTm.lines.every((l) => l.taxRate === 18 && l.cgst === l.sgst && l.igst === 0) && issuedTm.totals.cgst === issuedTm.totals.sgst && issuedTm.totals.igst === 0, show(issuedTm?.totals));
record('Invoice date today, due after the client\'s 30-day terms, balance = total', issuedTm.invoiceDate === today && issuedTm.dueDate === dates.shiftDateKey(today, 30)
  && issuedTm.balanceDue === issuedTm.totals.total && Number.isInteger(issuedTm.totals.total));
record('Supplier and recipient are snapshotted with their GSTINs; bank printed', issuedTm.supplier.gstin === orgGstin && /^23/.test(issuedTm.recipient.gstin) && issuedTm.bank.ifsc === 'TEST0001234');
record('Amount in words in rupees', /^Rupees .* Only$/.test(issuedTm.amountInWords), issuedTm.amountInWords);
const lockedSheet = await Timesheet.findOne({ employee: david._id, weekStart: W2.from }).lean();
const lockedLine = lockedSheet.lines.find((l) => String(l.project) === String(P1._id));
record('Hours are locked: invoiced with the number', lockedLine.billing[0].state === 'Invoiced' && lockedLine.invoicedHours === lockedLine.totalHours && lockedLine.invoiceRef === issuedTm.number);
r = await call('POST', `/timesheets/${lockedSheet._id}/lines/${lockedLine.id}/reopen`, PM, { reason: 'Client asked for a split' });
record('Invoiced hours cannot be reopened', r.status === 409 && /invoiced/.test(r.body?.message));
r = await call('POST', `/invoices/${manualInv.id}/issue`, SUPER, {});
const issuedManual = r.body?.data;
record('Numbers are sequential in the year', r.status === 200 && issuedManual.number === `AK/${fyShort}/0002`, `${r.status} ${issuedManual?.number}`);

section('Issued invoices are immutable');
r = await call('PUT', `/invoices/${tm.id}/lines/${davidLine.id}`, PM, { description: 'Edited' });
record('No line edits', r.status === 409 || r.status === 403, `${r.status}`);
r = await call('POST', `/invoices/${tm.id}/recompute`, PM);
record('No recompute', r.status === 409, `${r.status}`);
r = await call('POST', `/invoices/${tm.id}/cancel`, PAY, { reason: 'Wrong client' });
record('No cancel: only a full credit note cancels an issued invoice', r.status === 409 && /full credit note/.test(r.body?.message));
r = await call('PATCH', `/invoices/${tm.id}`, PM, { notes: 'x' });
record('No note edits', r.status === 409, `${r.status}`);

section('Inter-state milestone invoice');
await call('POST', `/invoices/${seededMs.id}/submit`, PM, {});
await call('POST', `/invoices/${seededMs.id}/approve`, PAY, {});
r = await call('POST', `/invoices/${seededMs.id}/issue`, PAY, {});
const msInv = r.body?.data;
record('Sahyadri (Maharashtra) is inter-state: IGST at 18%', r.status === 200 && msInv.taxRegime === 'InterState' && msInv.totals.igst === msInv.totals.taxable * 0.18
  && msInv.totals.cgst === 0 && msInv.placeOfSupply.stateCode === '27', show(msInv?.totals));
let p2 = await Project.findById(P2._id).lean();
const ms = p2.milestones.find((m) => m.id === msInv.lines[0].milestoneId);
record('The milestone is now Invoiced with the number', ms.status === 'Invoiced' && ms.invoiceRef === msInv.number);
record('Place of supply comes from the GSTIN, else the billing state', placeOfSupplyFor({ type: 'Domestic', gstin: '27AAGCS7315R1Z1', billingAddress: { stateCode: '23' } }).stateCode === '27'
  && placeOfSupplyFor({ type: 'Domestic', gstin: null, billingAddress: { stateCode: '29' } }).stateName === 'Karnataka');

section('Retainer periods');
r = await call('POST', '/invoices/draft', PAY, { projectId: String(P3._id), source: 'Retainer', retainerPeriod: today.slice(0, 7) });
record('A retainer month already on an invoice is refused', r.status === 409 && /already invoiced/.test(r.body?.message), r.body?.message);
const lastMonth = dates.shiftMonthKey(today.slice(0, 7), -1);
r = await call('POST', '/invoices/draft', PAY, { projectId: String(P3._id), source: 'Retainer', retainerPeriod: lastMonth });
const retDraft = r.body?.data;
record('Another month drafts', r.status === 201 && retDraft.retainerPeriod === lastMonth && retDraft.lines[0].amount === 8500);
r = await call('POST', `/invoices/${retDraft.id}/cancel`, PAY, { reason: 'Client asked to combine months' });
record('Cancelling the draft frees the month', r.status === 200 && r.body.data.status === 'Cancelled' && r.body.data.retainerKey === null);
r = await call('POST', '/invoices/draft', PAY, { projectId: String(P3._id), source: 'Retainer', retainerPeriod: lastMonth });
record('…so it can be drafted again', r.status === 201);
r = await call('POST', '/invoices/draft', PAY, { projectId: String(P3._id), source: 'Retainer', retainerPeriod: dates.shiftMonthKey(today.slice(0, 7), 1) });
record('A month whose billing day has not come is refused', r.status === 422, `${r.status}`);

section('Export invoice under LUT');
await call('POST', `/invoices/${seededRet.id}/submit`, PAY, {});
r = await call('POST', `/invoices/${seededRet.id}/approve`, SUPER, {});
record('Export draft approved by a different user', r.status === 200);
r = await call('POST', `/invoices/${seededRet.id}/issue`, SUPER, {});
record('Issue refused without LUT, exchange rate and SWIFT', r.status === 422 && ['Letter of Undertaking ARN', 'exchange rate', 'SWIFT'].every((s) => r.body.errors.some((e) => e.message.includes(s))), show(r.body?.errors));
r = await call('PUT', `/invoices/${seededRet.id}/exchange-rate`, PM, { rate: 83.25, source: 'RBI reference rate', asOf: today });
record('A PM cannot record an exchange rate', r.status === 403);
r = await call('PUT', `/invoices/${seededRet.id}/exchange-rate`, SUPER, { rate: 83.25, source: '', asOf: today });
record('An exchange rate needs its source', r.status === 422);
r = await call('PUT', `/invoices/${seededRet.id}/exchange-rate`, SUPER, { rate: 83.25, source: 'RBI reference rate', asOf: today });
record('Finance records the rate with its source and date', r.status === 200 && r.body.data.exchangeRate.rate === 83.25 && r.body.data.totals.totalInr === 707625);
await call('PUT', '/settings/invoicing', SUPER, { ...invoicingBody, bankSwift: 'TESTINBB', lutArn: 'AD230326000123X', lutValidFrom: dates.shiftDateKey(today, -400), lutValidTo: dates.shiftDateKey(today, -1) });
r = await call('POST', `/invoices/${seededRet.id}/issue`, SUPER, {});
record('An expired LUT is refused', r.status === 422 && r.body.errors.some((e) => /does not cover/.test(e.message)), show(r.body?.errors));
await call('PUT', '/settings/invoicing', SUPER, { ...invoicingBody, bankSwift: 'TESTINBB', lutArn: 'AD230326000123X', lutValidFrom: dates.shiftDateKey(today, -30), lutValidTo: dates.shiftDateKey(today, 330) });
r = await call('POST', `/invoices/${seededRet.id}/issue`, SUPER, {});
const expInv = r.body?.data;
record(`Export invoice issued in the shared series (AK/${fyShort}/0004)`, r.status === 200 && expInv.number === `AK/${fyShort}/0004` && expInv.kind === 'ExportInvoice', `${r.status} ${r.body?.message}`);
record('Zero-rated, in USD, with the LUT and INR equivalent', expInv.totals.totalTax === 0 && expInv.totals.total === 8500 && expInv.totals.roundOff === 0
  && expInv.lut.arn === 'AD230326000123X' && expInv.totals.totalInr === 707625 && expInv.currency === 'USD');
record('Amount in words in US dollars', expInv.amountInWords === 'US Dollars Eight Thousand Five Hundred Only', expInv.amountInWords);

section('Payments and TDS');
r = await call('POST', `/invoices/${tm.id}/payments`, PAY, { date: today, amount: issuedTm.totals.total + 1, mode: 'NEFT', reference: 'UTR0001' });
record('A payment above the balance is refused', r.status === 422 && /balance due/.test(r.body?.message));
r = await call('POST', `/invoices/${tm.id}/payments`, PAY, { date: today, amount: 1000, mode: 'NEFT', reference: 'UTR0001', bankCharges: 10 });
record('Bank charges apply to export invoices only', r.status === 422);
r = await call('POST', `/invoices/${tm.id}/payments`, PM, { date: today, amount: 1000, mode: 'NEFT', reference: 'UTR0001' });
record('A PM cannot record payments', r.status === 403);
const half = Math.round(issuedTm.totals.total / 2);
r = await call('POST', `/invoices/${tm.id}/payments`, PAY, { date: today, amount: half, mode: 'NEFT', reference: 'UTR2026100700001' });
record('A partial payment makes it PartiallyPaid', r.status === 201 && r.body.data.status === 'PartiallyPaid' && r.body.data.balanceDue === issuedTm.totals.total - half);
const tdsAmount = Math.round(issuedTm.totals.taxable * 0.1);
r = await call('POST', `/invoices/${tm.id}/tds`, PAY, { section: '194J', ratePercent: 10, amount: tdsAmount, deductedOn: today, certificateStatus: 'Pending' });
record('TDS deducted by the client is recorded against the balance', r.status === 201 && r.body.data.tdsTotal === tdsAmount && r.body.data.status === 'PartiallyPaid');
const tdsId = r.body?.data?.tds?.[0]?.id;
r = await call('PATCH', `/invoices/${tm.id}/tds/${tdsId}`, PAY, { certificateStatus: 'Received' });
record('A received certificate needs its quarter', r.status === 422);
r = await call('PATCH', `/invoices/${tm.id}/tds/${tdsId}`, PAY, { certificateStatus: 'Received', quarter: `Q3 ${fy}` });
record('Form 16A received for the quarter', r.status === 200 && r.body.data.tds[0].certificateStatus === 'Received');
const remaining = (await Invoice.findById(tm.id).lean()).balanceDue;
r = await call('POST', `/invoices/${tm.id}/payments`, PAY, { date: today, amount: remaining, mode: 'RTGS', reference: 'UTR2026100700002' });
record('Payments + TDS = total → Paid', r.status === 201 && r.body.data.status === 'Paid' && r.body.data.balanceDue === 0, show(r.body?.data?.status));
r = await call('POST', `/invoices/${expInv.id}/tds`, PAY, { section: '194J', ratePercent: 10, amount: 10, deductedOn: today, certificateStatus: 'Pending' });
record('TDS does not apply to an export invoice', r.status === 422 && /export/.test(r.body?.message));
r = await call('POST', `/invoices/${expInv.id}/payments`, PAY, { date: today, amount: 8450, mode: 'SWIFT', reference: 'SWIFT-MT103-77', bankCharges: 50, inrRealised: 700000 });
record('Export payment with bank charges and INR realised', r.status === 201 && r.body.data.status === 'PartiallyPaid' && r.body.data.balanceDue === 50);

section('Overdue and ageing');
await Invoice.updateOne({ _id: manualInv.id }, { $set: { invoiceDate: dates.shiftDateKey(today, -75), dueDate: dates.shiftDateKey(today, -45) } });
r = await call('GET', '/invoices?overdue=true', PAY);
record('Overdue filter lists issued, unpaid invoices past their due date', r.status === 200 && r.body.data.length === 1 && r.body.data[0].id === manualInv.id && r.body.data[0].daysOverdue === 45, show(r.body?.data?.map((i) => [i.number, i.daysOverdue])));
r = await call('GET', '/invoices/receivables', PAY);
const rec = r.body?.data;
const bucket = (k) => rec?.buckets?.find((b) => b.key === k);
const msBal = (await Invoice.findById(msInv.id).lean()).balanceDue;
record('Ageing: 75 days old in 61–90, today\'s in 0–30, export converted at its rate', r.status === 200 && bucket('61-90').amountInr === issuedManual.totals.total
  && bucket('0-30').amountInr === msBal + 50 * 83.25 && rec.overdueCount === 1 && rec.totalInr === issuedManual.totals.total + msBal + 50 * 83.25, show(rec?.buckets));
r = await call('GET', '/invoices/receivables', PM);
record('PM receivables are their projects only', r.status === 200 && r.body.data.invoices.length > 0 && r.body.data.invoices.every((i) => [P1.code, P2.code, P5.code].includes(i.projectCode)) && !r.body.data.invoices.some((i) => i.projectCode === P3.code));
r = await call('GET', '/invoices/summary', PAY);
record('Finance summary: outstanding and overdue count', r.status === 200 && r.body.data.finance.overdueCount === 1 && r.body.data.finance.outstandingInr === rec.totalInr);
r = await call('GET', '/invoices/summary', PM);
record('PM summary: unbilled work on own projects', r.status === 200 && r.body.data.projectManager.projects >= 2 && typeof r.body.data.projectManager.unbilledHours === 'number' && r.body.data.finance === null, show(r.body?.data));

section('Credit notes');
const msLine = msInv.lines[0];
r = await call('POST', `/invoices/${msInv.id}/credit-notes`, PM, { type: 'Partial', reason: 'Scope reduced', credits: [{ lineId: msLine.id, amount: 10000 }] });
record('A PM cannot raise a credit note', r.status === 403);
r = await call('POST', `/invoices/${msInv.id}/credit-notes`, PAY, { type: 'Partial', reason: 'Discovery workshop shortened by agreement', credits: [{ lineId: msLine.id, amount: 10000 }] });
const pcn = r.body?.data;
record('Partial credit note: IGST reversed in proportion', r.status === 201 && pcn.status === 'PendingApproval' && pcn.totals.igst === 1800 && pcn.totals.total === 11800 && pcn.number === null, show(pcn?.totals));
r = await call('POST', `/invoices/${msInv.id}/credit-notes`, PAY, { type: 'Partial', reason: 'Another', credits: [{ lineId: msLine.id, amount: 1 }] });
record('One pending credit note per invoice at a time', r.status === 409);
r = await call('POST', `/credit-notes/${pcn.id}/approve`, PAY, {});
record('The raiser cannot approve it', r.status === 403);
r = await call('POST', `/credit-notes/${pcn.id}/approve`, SUPER, {});
record('Another finance user approves', r.status === 200 && r.body.data.status === 'Approved');
r = await call('POST', `/credit-notes/${pcn.id}/issue`, SUPER, {});
record(`Issued as AK/CN/${fyShort}/0001`, r.status === 200 && r.body.data.number === `AK/CN/${fyShort}/0001` && r.body.data.number.length <= 16, `${r.status} ${r.body?.message}`);
let msAfter = await Invoice.findById(msInv.id).lean();
record('The invoice balance falls by the credit; it stays Issued', msAfter.balanceDue === msInv.totals.total - 11800 && msAfter.creditedTotal === 11800 && msAfter.status === 'Issued');
r = await call('POST', `/invoices/${msInv.id}/credit-notes`, PAY, { type: 'Full', reason: 'Milestone re-baselined; invoice withdrawn' });
const fcn = r.body?.data;
record('Full credit note credits exactly what remains', r.status === 201 && near(fcn.totals.total, msInv.totals.total - 11800), show(fcn?.totals));
await call('POST', `/credit-notes/${fcn.id}/approve`, SUPER, {});
r = await call('POST', `/credit-notes/${fcn.id}/issue`, SUPER, {});
msAfter = await Invoice.findById(msInv.id).lean();
p2 = await Project.findById(P2._id).lean();
const msReleased = p2.milestones.find((m) => m.id === msLine.milestoneId);
record('Full credit note cancels the invoice', r.status === 200 && msAfter.status === 'Cancelled' && msAfter.balanceDue === 0);
record('…and releases the milestone for re-invoicing', msReleased.status === 'Completed' && msReleased.invoiceRef === null);
r = await call('POST', '/invoices/draft', PM, { projectId: String(P2._id), source: 'Milestones', milestoneIds: [msLine.milestoneId] });
record('The released milestone drafts again', r.status === 201, `${r.status} ${r.body?.message}`);
r = await call('POST', `/invoices/${tm.id}/credit-notes`, PAY, { type: 'Full', reason: 'Withdraw' });
record('A full credit note is refused once payments are recorded', r.status === 422 && /payments or TDS/.test(r.body?.message));

// Full credit note on a T&M invoice releases its hours.
await call('POST', `/invoices/${seededTm.id}/submit`, PM, {});
await call('POST', `/invoices/${seededTm.id}/approve`, PAY, {});
r = await call('POST', `/invoices/${seededTm.id}/issue`, PAY, {});
const w3Inv = r.body?.data;
r = await call('POST', `/invoices/${w3Inv.id}/credit-notes`, PAY, { type: 'Full', reason: 'Hours billed against the wrong purchase order' });
await call('POST', `/credit-notes/${r.body.data.id}/approve`, SUPER, {});
r = await call('POST', `/credit-notes/${r.body.data.id}/issue`, SUPER, {});
const w3Sheet = await Timesheet.findOne({ employee: david._id, weekStart: W3.from }).lean();
const w3Line = w3Sheet.lines.find((l) => String(l.project) === String(P1._id));
record('A full credit note releases the billed hours', r.status === 200 && w3Line.billing.length === 0 && w3Line.invoicedHours === 0 && w3Line.invoiceRef === null, show(w3Line?.billing));
r = await call('POST', '/invoices/draft', PM, { projectId: String(P1._id), source: 'Hours', periodFrom: W3.from, periodTo: W3.to });
record('…which can be drafted again', r.status === 201, `${r.status} ${r.body?.message}`);
r = await call('POST', `/invoices/${r.body.data.id}/cancel`, PM, { reason: 'Re-raise next week against the right PO' });
const w3Back = (await Timesheet.findOne({ employee: david._id, weekStart: W3.from }).lean()).lines.find((l) => String(l.project) === String(P1._id));
record('Cancelling a draft releases its reservations', r.status === 200 && w3Back.billing.length === 0);
r = await call('GET', '/credit-notes?limit=50', PM);
record('PM reads credit notes of own projects', r.status === 200 && r.body.data.length === 3 && r.body.data.every((n) => [P1.code, P2.code].includes(n.projectCode)));
r = await call('GET', '/credit-notes', EMP);
record('Employee cannot read credit notes', r.status === 403);

// A partial credit note that covers the whole balance settles the invoice (nothing left to collect).
r = await call('POST', '/invoices/draft', PAY, {
  projectId: String(P5._id), source: 'Manual',
  manualLines: [{ description: 'Training session, 3.333 hours', sacCode: '998314', quantity: 3.333, unit: 'hours', rate: 999.99, reason: 'Agreed by email' }],
});
const wholeInv = r.body?.data;
await call('POST', `/invoices/${wholeInv.id}/submit`, PAY, {});
await call('POST', `/invoices/${wholeInv.id}/approve`, SUPER, {});
r = await call('POST', `/invoices/${wholeInv.id}/issue`, SUPER, {});
const wholeIssued = r.body?.data;
// 3.333 × 999.99 = 3332.97; CGST = SGST = 9% = 299.97 each; 3932.91 → 3933, round-off 0.09.
record('Odd quantity × rate: line, tax split and round-off to the paise', wholeIssued?.totals?.taxable === 3332.97 && wholeIssued.totals.cgst === 299.97
  && wholeIssued.totals.sgst === 299.97 && wholeIssued.totals.total === 3933 && near(wholeIssued.totals.roundOff, 0.09), show(wholeIssued?.totals));
r = await call('POST', `/invoices/${wholeInv.id}/credit-notes`, PAY, { type: 'Partial', reason: 'Session not delivered', credits: [{ lineId: wholeIssued.lines[0].id, amount: 3332.97 }] });
const wholeCn = r.body?.data;
record('A partial credit of the whole line reverses its tax exactly', r.status === 201 && wholeCn.totals.cgst === 299.97 && wholeCn.totals.total === 3933, show(wholeCn?.totals));
await call('POST', `/credit-notes/${wholeCn.id}/approve`, SUPER, {});
r = await call('POST', `/credit-notes/${wholeCn.id}/issue`, SUPER, {});
const wholeAfter = await Invoice.findById(wholeInv.id).lean();
record('…and an invoice credited down to a zero balance is no longer open (Paid, not Issued)', r.status === 200 && wholeAfter.balanceDue === 0 && wholeAfter.status === 'Paid', show({ status: wholeAfter.status, balance: wholeAfter.balanceDue }));
r = await call('GET', '/invoices/receivables', PAY);
record('…nor listed in receivables', r.status === 200 && !r.body.data.invoices.some((i) => i.id === wholeInv.id));

section('Documents and email');
r = await call('GET', `/invoices/${tm.id}/document`, PM);
const html = r.body?.data?.html ?? '';
record('Printable tax invoice: GSTINs, SAC, CGST/SGST split, amount in words, bank', r.status === 200 && html.includes('Tax Invoice') && html.includes(orgGstin)
  && html.includes(issuedTm.recipient.gstin) && html.includes('998314') && html.includes('CGST') && html.includes('SGST') && html.includes(issuedTm.amountInWords)
  && html.includes('TEST0001234') && r.body.data.fileName === `AK-${fyShort}-0001.html`);
r = await call('GET', `/invoices/${expInv.id}/document`, PAY);
record('Printable export invoice: LUT declaration, rate and INR equivalent', r.body.data.html.includes('without payment of integrated tax') && r.body.data.html.includes('AD230326000123X')
  && r.body.data.html.includes('US Dollars Eight Thousand Five Hundred Only') && r.body.data.html.includes('₹7,07,625.00'));
r = await call('GET', `/invoices/${(await Invoice.findOne({ status: 'Draft' }).lean())._id}/document`, PAY);
record('A draft prints as a draft, without a number', r.body.data.html.includes('DRAFT') && r.body.data.html.includes('Not issued'));
r = await call('POST', `/invoices/${tm.id}/email`, PAY, {});
record('Email with mail unconfigured is a 503, never a fake success', r.status === 503 && r.body?.code === 'MAIL_NOT_CONFIGURED', `${r.status} ${r.body?.code}`);
const sent = [];
mail.setMailTransport({ async send(message) { sent.push(message); return { messageId: 'fake-1' }; } });
env.mail.from = 'billing@alkhomasi.example';
env.mail.host = 'smtp.example.test';
r = await call('POST', `/invoices/${tm.id}/email`, PAY, { message: 'Please find the invoice attached.' });
record('Configured mail sends the invoice to the client contact with the document attached', r.status === 200 && sent.length === 1
  && sent[0].to[0] === issuedTm.recipient.contactEmail && sent[0].raw.includes('Content-Disposition: attachment') && (await Invoice.findById(tm.id).lean()).emails.length === 1);
env.mail.from = '';
env.mail.host = '';
mail.setMailTransport(null);
r = await call('POST', `/invoices/${tm.id}/email`, PM, {});
record('A PM cannot email invoices', r.status === 403);

section('E-invoicing seam');
const eInv = await import('../src/services/eInvoice.service.js');
record('Issued invoices record e-invoicing as NotApplicable while no IRN provider is connected', issuedTm.eInvoice.status === 'NotApplicable' && !eInv.isEInvoicingConfigured());
let refused503 = false;
try { await eInv.generateIrn(issuedTm); } catch (e) { refused503 = e.statusCode === 503 && e.code === 'E_INVOICE_NOT_CONFIGURED'; }
record('Generating an IRN without a provider is a typed 503', refused503);

section('Audit');
const actions = new Set((await AuditLog.find({ module: 'Invoicing' }).lean()).map((a) => a.action));
const expected = ['invoice.draft', 'invoice.line_add', 'invoice.line_remove', 'invoice.submit', 'invoice.approve', 'invoice.issue', 'invoice.cancel', 'invoice.exchange_rate',
  'invoice.payment', 'invoice.tds', 'invoice.tds_certificate', 'invoice.email', 'invoice.credited', 'credit_note.create', 'credit_note.approve', 'credit_note.issue', 'invoicing.gst_sign_off'];
record('Every invoicing write is audited', expected.every((a) => actions.has(a)), `missing ${expected.filter((a) => !actions.has(a))}`);
const issueRow = await AuditLog.findOne({ action: 'invoice.issue', entityId: tm.id }).lean();
record('…with the actor, page and number', issueRow?.actorName === 'Rachel Green' && issueRow.page === '/billing/invoices' && issueRow.changes?.number?.to === issuedTm.number, show(issueRow));
record('Settings › Invoicing changes are audited', await AuditLog.exists({ action: 'settings.update', entityId: 'invoicing' }));

// The client master is not touched by invoicing.
record('Invoicing never edits the client record', (await Client.countDocuments({ updatedBy: { $ne: null } })) === 0);
record('Credit notes in the store match the API', (await CreditNote.countDocuments({ status: 'Issued' })) === 4);

console.log(`\n${'='.repeat(62)}`);
console.log(`  PASSED: ${passed}    FAILED: ${failed}`);
if (failures.length) { console.log('\nFailures:'); failures.forEach((f) => console.log(`  - ${f}`)); }
console.log('='.repeat(62));

await new Promise((res) => server.close(res));
realExit(failed ? 1 : 0);
