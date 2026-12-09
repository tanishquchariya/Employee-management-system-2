/**
 * The demo organisation: departments, designations, employees, the demo user
 * accounts that match the frontend's role switcher, plus attendance, leave,
 * payroll, performance, projects and invoicing history.
 *
 *   npm run db:seed:demo   loads it onto a database `npm run db:setup` has set
 *                          up; refuses a database that already holds data
 *   npm run db:reset       drops the database, runs db:setup, loads it
 *
 * Development and test only: production is refused, with no override.
 */
import crypto from 'crypto';
import mongoose from 'mongoose';
import { LEAVE_FINAL_APPROVED } from '../models/leave.model.js';
import { connectDatabase, disconnectDatabase } from '../config/database.js';
import { logger } from '../config/logger.js';
import { env } from '../config/env.js';
import {
  User, Employee, Department, Designation, SystemSettings,
  AttendanceRecord, Shift, LeaveRequest, PayrollRecord, SalaryStructure, SalaryHistory,
  PerformanceReview, PerformanceGoal, AppraisalCycle, Notification,
  CertificateTemplate, CertificateLog, TraineeBatch, Trainee,
  OvertimeRequest, AttendanceCorrectionRequest, BonusDeduction,
  ContinuousFeedback, PromotionRecord, SavedReport, ScheduledReport, AuditLog,
} from '../models/index.js';
import { currentMonthKey } from '../utils/dates.js';
import { seedEmployeeCodeCounter, verifyDemo, snapshotRowIds } from './demoChecks.js';
import { setupDatabase, setupAndReport, printSetupSummary, reportInvariants, SETUP_RECORD_ID } from '../db/setup.js';
import { announceTarget, dropConnectedDatabase } from '../db/guards.js';
import { DEFAULT_SETTINGS } from '../modules/settings/settings.defaults.js';
import { ROLES } from '../config/permissions.js';
import { calculatePayslip } from '../engines/payroll.engine.js';
import { unconfirmedPayrollStatutoryBlocks } from '../modules/payroll/payroll.service.js';
import { normaliseLeaveType, splitByLeaveYear, noticeRuleText } from '../engines/leave.engine.js';
import { isWeekend, isHoliday } from '../engines/attendance.engine.js';
import { seedProjects } from './projects.seed.js';

// Bump when seed data changes. Logged on every run so the version actually
// executing is never in question.
export const SEED_BUILD = '2026.10.07-1';

const PASSWORD = env.seed.defaultPassword;

/*
 * Seeded accounts share one known password, so they must change it at first
 * sign-in. The test suites sign in as these accounts directly and exercise the
 * whole API, so under NODE_ENV=test the flag is left clear.
 */
export const SEED_MUST_CHANGE_PASSWORD = !env.isTest;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', 'mongodb-memory']);

/** Every host named by a MongoDB connection string (both URI schemes). */
export function mongoUriHosts(uri) {
  const match = /^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]*)/i.exec(String(uri ?? '').trim());
  if (!match || !match[1]) return [];
  return match[1].split(',').map((entry) => {
    const host = entry.trim();
    if (host.startsWith('[')) return host.slice(1, host.indexOf(']')).toLowerCase();
    return host.replace(/:\d+$/, '').toLowerCase();
  }).filter(Boolean);
}

/**
 * Refusals, returned as messages. Production is refused outright: demo data
 * and accounts sharing a published password have no place there. The host
 * check holds whatever NODE_ENV says, because NODE_ENV can be wrong.
 */
export function seedRefusals({ uri = env.mongoUri, isProduction = env.isProduction, password = PASSWORD, vars = process.env } = {}) {
  const problems = [];
  const optedIn = (name) => String(vars[name] ?? '').trim().toLowerCase() === 'true';

  if (isProduction) {
    problems.push('NODE_ENV is production. Demo data is for development and test only; use `npm run db:setup` for production.');
  }

  const hosts = mongoUriHosts(uri);
  const remote = hosts.length === 0 ? ['(unparseable connection string)'] : hosts.filter((h) => !LOCAL_HOSTS.has(h));
  if (remote.length && !optedIn('ALLOW_REMOTE_SEED')) {
    problems.push(`MONGODB_URI points at a non-local host (${remote.join(', ')}). `
      + 'Set ALLOW_REMOTE_SEED=true if seeding that database is genuinely intended.');
  }

  if (!password) {
    problems.push('SEED_DEFAULT_PASSWORD is not set. Outside development and test the seed will not '
      + 'create accounts with the password published in this repository.');
  }
  return problems;
}

export const DEPARTMENTS = [
  { name: 'Engineering', code: 'ENG', location: 'Gwalior, Madhya Pradesh', annualBudget: 4_200_000, spentBudget: 2_780_000, description: 'Builds and maintains the product platform.' },
  { name: 'Human Resources', code: 'HR', location: 'Gwalior, Madhya Pradesh', annualBudget: 900_000, spentBudget: 540_000, description: 'People operations, hiring and employee experience.' },
  { name: 'Finance', code: 'FIN', location: 'Gwalior, Madhya Pradesh', annualBudget: 1_100_000, spentBudget: 690_000, description: 'Payroll, accounting and financial planning.' },
  { name: 'Sales', code: 'SLS', location: 'Bengaluru, Karnataka', annualBudget: 2_400_000, spentBudget: 1_610_000, description: 'Revenue generation and account management.' },
  { name: 'Marketing', code: 'MKT', location: 'Remote (India)', annualBudget: 1_300_000, spentBudget: 820_000, description: 'Brand, demand generation and communications.' },
  { name: 'Operations', code: 'OPS', location: 'Indore, Madhya Pradesh', annualBudget: 800_000, spentBudget: 470_000, description: 'Facilities, vendor management and internal tooling.' },
];

export const DESIGNATIONS = [
  { title: 'Senior Software Engineer', code: 'SSE', level: 'Senior', dept: 'Engineering', minSalary: 130000, maxSalary: 185000 },
  { title: 'Software Engineer', code: 'SWE', level: 'Mid', dept: 'Engineering', minSalary: 95000, maxSalary: 135000 },
  { title: 'Engineering Manager', code: 'EM', level: 'Lead', dept: 'Engineering', minSalary: 160000, maxSalary: 215000 },
  { title: 'HR Director', code: 'HRD', level: 'Executive', dept: 'Human Resources', minSalary: 145000, maxSalary: 195000 },
  { title: 'HR Executive', code: 'HRE', level: 'Junior', dept: 'Human Resources', minSalary: 55000, maxSalary: 78000 },
  { title: 'Payroll Manager', code: 'PM', level: 'Senior', dept: 'Finance', minSalary: 105000, maxSalary: 140000 },
  { title: 'Chief Executive Officer', code: 'CEO', level: 'Executive', dept: 'Operations', minSalary: 260000, maxSalary: 400000 },
  { title: 'Sales Representative', code: 'SR', level: 'Mid', dept: 'Sales', minSalary: 62000, maxSalary: 95000 },
  { title: 'Marketing Specialist', code: 'MS', level: 'Mid', dept: 'Marketing', minSalary: 68000, maxSalary: 98000 },
  { title: 'Team Lead', code: 'TL', level: 'Lead', dept: 'Engineering', minSalary: 140000, maxSalary: 180000 },
  { title: 'Project Manager', code: 'PRJM', level: 'Lead', dept: 'Engineering', minSalary: 70000, maxSalary: 95000 },
];

/**
 * The eight accounts mirror the roles the frontend's demo switcher expects, so
 * every RBAC path in the UI can be exercised against a real, permission-checked
 * session rather than a client-side pretend one.
 */
export const PEOPLE = [
  { first: 'Eleanor', dob: '1975-02-18', last: 'Vance', email: 'eleanor.vance@company.com', role: ROLES.SUPER_ADMIN, dept: 'Operations', designation: 'Chief Executive Officer', salary: 1920000, joinDate: '2018-03-12', isHead: true },
  { first: 'Marcus', dob: '1982-07-09', last: 'Sterling', email: 'marcus.sterling@company.com', role: ROLES.HR_ADMIN, dept: 'Human Resources', designation: 'HR Director', salary: 1010000, joinDate: '2019-06-03', isHead: true },
  { first: 'Ethan', dob: '1996-05-03', last: 'Wright', email: 'ethan.wright@company.com', role: ROLES.HR_EXECUTIVE, dept: 'Human Resources', designation: 'HR Executive', salary: 400000, joinDate: '2022-09-19' },
  { first: 'Sophia', dob: '1985-10-21', last: 'Chen', email: 'sophia.chen@company.com', role: ROLES.DEPARTMENT_MANAGER, dept: 'Engineering', designation: 'Engineering Manager', salary: 1150000, joinDate: '2020-01-20', isHead: true },
  { first: 'Rachel', dob: '1987-01-12', last: 'Green', email: 'rachel.green@company.com', role: ROLES.PAYROLL_MANAGER, dept: 'Finance', designation: 'Payroll Manager', salary: 740000, joinDate: '2021-04-05', isHead: true },
  { first: 'Lucas', dob: '1990-08-16', last: 'Moreno', email: 'lucas.moreno@company.com', role: ROLES.TEAM_LEAD, dept: 'Engineering', designation: 'Team Lead', salary: 950000, joinDate: '2021-11-08' },
  { first: 'David', dob: '1995-04-06', last: 'Kim', email: 'david.kim@company.com', role: ROLES.EMPLOYEE, dept: 'Engineering', designation: 'Software Engineer', salary: 710000, joinDate: '2023-02-13' },
  { first: 'Alex', dob: '1999-06-28', last: 'Rivera', email: 'alex.rivera@guest.com', role: ROLES.GUEST, dept: 'Operations', designation: 'Sales Representative', salary: 0, joinDate: '2025-01-06' },
  // Last, so every other seeded employee keeps the code it had before this persona had an account.
  { first: 'Priya', dob: '1990-03-22', last: 'Nair', email: 'priya.nair@company.com', role: ROLES.PROJECT_MANAGER, dept: 'Engineering', designation: 'Project Manager', salary: 940000, joinDate: '2020-07-14' },
];

export /**
 * Additional staff.
 *
 * The roster is deliberately larger than the eight role accounts: pagination,
 * search, department filters and the analytics charts all need volume before
 * they can be meaningfully exercised. Dates of birth are spread across the
 * calendar so the birthday/anniversary card has entries year-round.
 */
const EXTRA_STAFF = [
  { first: 'Tomas', last: 'Alvarez', dept: 'Engineering', designation: 'Software Engineer', salary: 670000, joinDate: '2023-08-21', dob: '1994-11-08' },
  { first: 'Hannah', last: 'Brooks', dept: 'Sales', designation: 'Sales Representative', salary: 470000, joinDate: '2022-03-02', dob: '1992-06-15' },
  { first: 'Daniel', last: 'Okafor', dept: 'Sales', designation: 'Sales Representative', salary: 500000, joinDate: '2021-10-11', dob: '1988-09-30' },
  { first: 'Mei', last: 'Tanaka', dept: 'Marketing', designation: 'Marketing Specialist', salary: 530000, joinDate: '2022-05-30', dob: '1993-01-19' },
  // Serving notice: resigned 30 days ago on a 60-day notice period.
  { first: 'Owen', last: 'Fletcher', dept: 'Marketing', designation: 'Marketing Specialist', salary: 490000, joinDate: '2024-01-15', dob: '1996-04-27',
    employment: { status: 'Notice Period', resignationDate: dateNDaysAgo(30), exitDate: dateNDaysAgo(-30), noticePeriodDays: 60 } },
  { first: 'Isabelle', last: 'Dubois', dept: 'Finance', designation: 'Payroll Manager', salary: 710000, joinDate: '2023-04-24', dob: '1991-08-05' },
  // Left 45 days ago after serving a full 30-day notice: an employee awaiting Full & Final.
  { first: 'Nathan', last: 'Reid', dept: 'Operations', designation: 'Sales Representative', salary: 430000, joinDate: '2024-06-17', dob: '1997-12-11',
    employment: { status: 'Separated', separationReason: 'Resigned', resignationDate: dateNDaysAgo(75), exitDate: dateNDaysAgo(45), noticePeriodDays: 30 } },
  { first: 'Grace', last: 'Whitfield', dept: 'Engineering', designation: 'Senior Software Engineer', salary: 890000, joinDate: '2021-02-08', dob: '1989-05-14' },
  { first: 'Arjun', last: 'Mehta', dept: 'Engineering', designation: 'Software Engineer', salary: 640000, joinDate: '2023-11-06', dob: '1995-07-23' },
  { first: 'Sofia', last: 'Rossi', dept: 'Engineering', designation: 'Software Engineer', salary: 650000, joinDate: '2024-03-18', dob: '1996-02-29' },
  { first: 'Kwame', last: 'Boateng', dept: 'Engineering', designation: 'Team Lead', salary: 910000, joinDate: '2020-09-28', dob: '1987-10-02' },
  { first: 'Linnea', last: 'Bergstrom', dept: 'Human Resources', designation: 'HR Executive', salary: 370000, joinDate: '2023-06-12', dob: '1994-03-08' },
  { first: 'Omar', last: 'Haddad', dept: 'Human Resources', designation: 'HR Executive', salary: 350000, joinDate: '2024-08-05', dob: '1998-01-25' },
  { first: 'Chloe', last: 'Fontaine', dept: 'Finance', designation: 'Payroll Manager', salary: 670000, joinDate: '2022-11-14', dob: '1990-09-17' },
  { first: 'Viktor', last: 'Novak', dept: 'Finance', designation: 'Payroll Manager', salary: 650000, joinDate: '2024-02-26', dob: '1992-12-04' },
  { first: 'Amara', last: 'Diallo', dept: 'Sales', designation: 'Sales Representative', salary: 550000, joinDate: '2021-07-19', dob: '1991-04-11' },
  // Resigned 10 days ago on a 90-day notice period.
  { first: 'Jonas', last: 'Lindqvist', dept: 'Sales', designation: 'Sales Representative', salary: 460000, joinDate: '2023-09-11', dob: '1995-11-20',
    employment: { status: 'Notice Period', resignationDate: dateNDaysAgo(10), exitDate: dateNDaysAgo(-80), noticePeriodDays: 90 } },
  { first: 'Ravi', last: 'Krishnan', dept: 'Sales', designation: 'Sales Representative', salary: 530000, joinDate: '2022-01-24', dob: '1989-06-07' },
  { first: 'Elena', last: 'Petrova', dept: 'Marketing', designation: 'Marketing Specialist', salary: 560000, joinDate: '2021-05-17', dob: '1990-08-30' },
  { first: 'Marcus', last: 'Bell', dept: 'Marketing', designation: 'Marketing Specialist', salary: 470000, joinDate: '2024-04-08', dob: '1997-03-13' },
  { first: 'Yuki', last: 'Nakamura', dept: 'Operations', designation: 'Sales Representative', salary: 440000, joinDate: '2023-01-30', dob: '1993-10-26' },
  { first: 'Adaeze', last: 'Nwosu', dept: 'Operations', designation: 'Sales Representative', salary: 490000, joinDate: '2022-08-15', dob: '1992-05-09' },
  { first: 'Felix', last: 'Hartmann', dept: 'Operations', designation: 'Sales Representative', salary: 410000, joinDate: '2024-09-02', dob: '1998-07-18' },
  { first: 'Nadia', last: 'Kowalski', dept: 'Engineering', designation: 'Software Engineer', salary: 680000, joinDate: '2022-06-20', dob: '1993-02-14' },
  { first: 'Peter', last: 'Ashworth', dept: 'Engineering', designation: 'Senior Software Engineer', salary: 970000, joinDate: '2019-11-25', dob: '1986-12-01' },
  { first: 'Zara', last: 'Hussain', dept: 'Human Resources', designation: 'HR Executive', salary: 380000, joinDate: '2022-04-11', dob: '1994-09-22' },
  { first: 'Diego', last: 'Ramirez', dept: 'Finance', designation: 'Payroll Manager', salary: 730000, joinDate: '2021-09-06', dob: '1988-11-15' },
  // Recent joiners on a six-month probation.
  { first: 'Ishaan', last: 'Verma', dept: 'Engineering', designation: 'Software Engineer', salary: 600000, joinDate: dateNDaysAgo(70), dob: '2001-03-15',
    employment: { isProbation: true, probationEndDate: dateNDaysAgo(70 - 182) } },
  { first: 'Ananya', last: 'Gupta', dept: 'Marketing', designation: 'Marketing Specialist', salary: 480000, joinDate: dateNDaysAgo(120), dob: '1999-10-04',
    employment: { isProbation: true, probationEndDate: dateNDaysAgo(120 - 182) } },
];

function pad(n) { return String(n).padStart(2, '0'); }

function dateNDaysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Weekend or configured holiday, by the same rules the attendance API enforces. */
function isNonWorkingDate(dateKey, attendanceRules = {}) {
  const weekendDays = attendanceRules.weekendDays || ['Saturday', 'Sunday'];
  return isWeekend(dateKey, weekendDays) || isHoliday(dateKey, attendanceRules.holidays || []);
}

/**
 * Boundary fixtures — deliberately placed ON the statutory thresholds.
 *
 * The main roster is realistic Indian CTC (₹3.5L–₹19.2L), which means every
 * person on it sits comfortably ABOVE the PF wage ceiling and ABOVE the ESI
 * eligibility limit. A green payroll run against that roster alone proves only
 * that the arithmetic never met a boundary.
 *
 * So these nine exist to straddle each one. `structure` pins the exact monthly
 * basic and allowances rather than letting the 55%/45% split derive them,
 * because a boundary you cannot land on precisely is not a boundary test.
 *
 *   #  monthly basic   monthly gross   annual (PT)   what it exercises
 *   1       9,900          18,000         216,000    PT nil band; PF under ceiling; ESI covered
 *   2      11,550          21,000         252,000    ESI limit exactly — inclusive, so covered
 *   3      11,550          21,001         252,012    ESI limit + ₹1 — NOT covered
 *   4      14,999          20,500         290,000    PF ceiling − ₹1; PT band 2 (₹125)
 *   5      15,000          22,000         360,000    PF ceiling exactly; PT band 3 (₹166, 12th ₹174)
 *   6      15,001          22,100         360,012    PF ceiling + ₹1 — employee share caps at ₹1,800
 *   7      18,000          25,000         400,000    PT band 3 upper edge (₹166)
 *   8      18,000          25,000         400,001    PT band 4 lower edge (₹208, 12th ₹212)
 *   9      11,000→13,000   20,000→23,000  240,000    ESI crossing mid-contribution-period
 *
 * Fixture 9 carries a mid-year raise and a matching salary-history record. ESI
 * coverage must continue to 31 March even though the gross now exceeds the
 * limit — a monthly threshold check would wrongly drop them in January, which
 * is precisely the defect the contribution-period rule exists to prevent. Its
 * `salary` is the POST-raise CTC; `midYearRaise.previousCTC` is where it came
 * from.
 *
 * `salary` (annual CTC, and the basis MP professional tax bands on) is
 * deliberately NOT 12 × monthly gross. Real CTC is higher than the sum of the
 * monthly components because it also carries the employer's PF and gratuity
 * provision — so the two figures diverging is correct, and CTC below 12 ×
 * gross would be the error.
 */
const BOUNDARY_FIXTURES = [
  {
    first: 'Kavita', last: 'Joshi', dept: 'Operations', designation: 'Sales Representative',
    salary: 216000, joinDate: '2024-06-10', dob: '2000-02-11',
    boundaryNote: 'PT nil band; PF under ceiling; ESI covered',
    structure: { monthlyBaseSalary: 9900, hra: 4500, transportAllowance: 1800, medicalAllowance: 1000, specialAllowance: 800 },
  },
  {
    first: 'Suresh', last: 'Patil', dept: 'Operations', designation: 'Sales Representative',
    salary: 252000, joinDate: '2023-04-03', dob: '1996-08-19',
    boundaryNote: 'ESI limit exactly ₹21,000 — inclusive, so covered',
    structure: { monthlyBaseSalary: 11550, hra: 5200, transportAllowance: 2000, medicalAllowance: 1250, specialAllowance: 1000 },
  },
  {
    first: 'Meena', last: 'Rathore', dept: 'Operations', designation: 'Sales Representative',
    salary: 252012, joinDate: '2023-04-03', dob: '1997-01-28',
    boundaryNote: 'ESI limit + ₹1 — not covered',
    structure: { monthlyBaseSalary: 11550, hra: 5200, transportAllowance: 2000, medicalAllowance: 1250, specialAllowance: 1001 },
  },
  {
    first: 'Anil', last: 'Deshmukh', dept: 'Human Resources', designation: 'HR Executive',
    salary: 290000, joinDate: '2022-11-21', dob: '1994-05-06',
    boundaryNote: 'PF ceiling − ₹1; PT band 2 (₹125/month)',
    structure: { monthlyBaseSalary: 14999, hra: 3000, transportAllowance: 1300, medicalAllowance: 700, specialAllowance: 501 },
  },
  {
    first: 'Lakshmi', last: 'Iyer', dept: 'Operations', designation: 'Sales Representative',
    salary: 360000, joinDate: '2021-09-13', dob: '1991-11-02',
    boundaryNote: 'PF ceiling exactly ₹15,000; PT band 3 (₹166, 12th month ₹174)',
    structure: { monthlyBaseSalary: 15000, hra: 4000, transportAllowance: 1500, medicalAllowance: 900, specialAllowance: 600 },
  },
  {
    first: 'Rajesh', last: 'Chauhan', dept: 'Operations', designation: 'Sales Representative',
    salary: 360012, joinDate: '2021-09-13', dob: '1990-07-24',
    boundaryNote: 'PF ceiling + ₹1 — employee share must cap at ₹1,800, not ₹1,800.12',
    structure: { monthlyBaseSalary: 15001, hra: 4000, transportAllowance: 1500, medicalAllowance: 900, specialAllowance: 699 },
  },
  {
    first: 'Divya', last: 'Menon', dept: 'Finance', designation: 'Payroll Manager',
    salary: 400000, joinDate: '2020-02-17', dob: '1989-03-30',
    boundaryNote: 'PT band 3 upper edge — ₹4,00,000 is still ₹166/month',
    structure: { monthlyBaseSalary: 18000, hra: 4500, transportAllowance: 1500, medicalAllowance: 600, specialAllowance: 400 },
  },
  {
    first: 'Vikram', last: 'Solanki', dept: 'Finance', designation: 'Payroll Manager',
    salary: 400001, joinDate: '2020-02-17', dob: '1988-12-09',
    boundaryNote: 'PT band 4 lower edge — ₹4,00,001 moves to ₹208/month, 12th month ₹212',
    structure: { monthlyBaseSalary: 18000, hra: 4500, transportAllowance: 1500, medicalAllowance: 600, specialAllowance: 400 },
  },
  {
    first: 'Farhan', last: 'Qureshi', dept: 'Marketing', designation: 'Marketing Specialist',
    salary: 276000, joinDate: '2023-07-05', dob: '1995-09-16',
    boundaryNote: 'ESI crossing mid-contribution-period — coverage must run to 31 March',
    structure: { monthlyBaseSalary: 13000, hra: 5500, transportAllowance: 2500, medicalAllowance: 1200, specialAllowance: 800 },
    /*
     * The raise that causes the crossing. Gross was ₹20,000 (covered) and is
     * now ₹23,000 (above the limit), effective in January of the second
     * contribution period.
     */
    midYearRaise: { effectiveDate: '2026-01-01', previousCTC: 240000, newCTC: 276000, reason: 'Market Adjustment' },
  },
];

async function seedDepartments() {
  const map = new Map();
  for (const dept of DEPARTMENTS) {
    const doc = await Department.findOneAndUpdate(
      { code: dept.code },
      { $setOnInsert: { ...dept, status: 'Active' } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    map.set(dept.name, doc);
  }
  departmentNamesById = new Map([...map.values()].map((d) => [String(d._id), d.name]));
  logger.info(`  departments ..... ${map.size}`);
  return map;
}

async function seedDesignations(departments) {
  for (const item of DESIGNATIONS) {
    await Designation.findOneAndUpdate(
      { title: item.title },
      {
        $setOnInsert: {
          title: item.title,
          code: item.code,
          level: item.level,
          department: departments.get(item.dept)?._id ?? null,
          minSalary: item.minSalary,
          maxSalary: item.maxSalary,
          status: 'Active',
        },
      },
      { upsert: true, setDefaultsOnInsert: true }
    );
  }
  logger.info(`  designations .... ${DESIGNATIONS.length}`);
}

async function seedEmployeesAndUsers(departments) {
  let counter = 1001;
  const employees = new Map();

  const all = [
    ...PEOPLE.map((p) => ({ ...p, hasAccount: true })),
    ...EXTRA_STAFF.map((p) => ({ ...p, hasAccount: false, email: `${p.first.toLowerCase()}.${p.last.toLowerCase()}@company.com` })),
    // Statutory boundary cases. No login accounts: they exist to be paid, not
    // to be signed in as.
    ...BOUNDARY_FIXTURES.map((p) => ({ ...p, hasAccount: false, email: `${p.first.toLowerCase()}.${p.last.toLowerCase()}@company.com` })),
  ];

  for (const person of all) {
    const department = departments.get(person.dept);
    const employee = await Employee.findOneAndUpdate(
      { email: person.email },
      {
        $setOnInsert: {
          employeeCode: `EMP-${counter}`,
          firstName: person.first,
          lastName: person.last,
          email: person.email,
          /*
           * A valid Indian mobile: 10 digits starting 6-9.
           *
           * This seeded `+1-555-NNNN`, a US number. The employee schema now
           * enforces the Indian format, so every seeded record held a phone the
           * application would refuse on the next edit — the record could not be
           * saved again without silently retyping a field the editor had not
           * touched.
           */
          phone: `98${String(90000000 + counter).slice(-8)}`,
          department: department._id,
          designation: person.designation,
          employmentType: 'Full-Time',
          status: 'Active',
          // Notice Period, Separated and probation details. Allocation is derived after projects are seeded.
          ...(person.employment ?? {}),
          joinDate: person.joinDate,
          dateOfBirth: person.dob ?? '',
          baseSalary: person.salary,
          location: department.location,
          gender: 'Other',
          timeline: [
            {
              id: `tl-${counter}-1`,
              title: 'Joined the company',
              date: person.joinDate,
              category: 'onboarding',
              description: `Started as ${person.designation} in ${person.dept}.`,
              author: 'System',
            },
          ],
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    employees.set(person.email, { employee, person });
    counter += 1;
  }

  // Department heads and reporting lines, applied once every employee exists.
  for (const { employee, person } of employees.values()) {
    if (person.isHead) {
      await Department.updateOne({ _id: employee.department }, { $set: { head: employee._id } });
    }
  }

  const manager = employees.get('sophia.chen@company.com')?.employee;
  if (manager) {
    const engineeringIds = [...employees.values()]
      .filter(({ person, employee: e }) => person.dept === 'Engineering' && String(e._id) !== String(manager._id))
      .map(({ employee: e }) => e._id);
    await Employee.updateMany({ _id: { $in: engineeringIds } }, { $set: { manager: manager._id } });
  }

  // Headcounts are stored on the department for fast dashboard reads.
  for (const department of departments.values()) {
    const count = await Employee.countDocuments({ department: department._id, status: { $ne: 'Separated' } });
    await Department.updateOne({ _id: department._id }, { $set: { employeeCount: count } });
  }

  let accountCount = 0;
  for (const person of PEOPLE) {
    const { employee } = employees.get(person.email);
    const existing = await User.findOne({ email: person.email });
    if (existing) continue;

    await User.create({
      name: `${person.first} ${person.last}`,
      email: person.email,
      password: PASSWORD,
      role: person.role,
      employeeId: employee._id,
      title: person.designation,
      department: person.dept,
      isActive: true,
      mustChangePassword: SEED_MUST_CHANGE_PASSWORD,
    });
    accountCount += 1;
  }

  logger.info(`  employees ....... ${employees.size}`);
  logger.info(`  user accounts ... ${accountCount} created`);
  return employees;
}

/*
 * `paidBreakMinutes` is set explicitly on every shift: recorded break up to it
 * counts as worked, anything beyond is deducted. (A shift without it pays no
 * break; the synthesised default shift is that case.)
 */
export const SHIFTS = [
    { name: 'General Shift', code: 'GEN', startTime: '09:00', endTime: '18:00', breakDurationMinutes: 60, paidBreakMinutes: 15, color: '#6366f1', description: 'Standard weekday shift. 60-minute lunch; the first 15 minutes of recorded break are paid.' },
    { name: 'Early Shift', code: 'EARLY', startTime: '07:00', endTime: '16:00', breakDurationMinutes: 60, paidBreakMinutes: 15, color: '#22c55e', description: 'Early start for operations cover. 15 minutes of break paid.' },
    { name: 'Late Shift', code: 'LATE', startTime: '12:00', endTime: '21:00', breakDurationMinutes: 45, paidBreakMinutes: 0, color: '#f59e0b', description: 'Afternoon-to-evening cover. No paid break.' },
];

// `code` is required and uniquely indexed, so every shift must carry one.
async function seedShifts() {
  const shifts = SHIFTS;
  for (const shift of shifts) {
    await Shift.findOneAndUpdate(
      { code: shift.code },
      { $setOnInsert: shift },
      { upsert: true, setDefaultsOnInsert: true, runValidators: true }
    );
  }
  logger.info(`  shifts .......... ${shifts.length}`);
}

async function seedAttendance(employees) {
  const staff = [...employees.values()].map(({ employee }) => employee);
  const operations = [];
  const settings = await SystemSettings.findOne({ key: 'SYSTEM' }).lean();
  const attendanceRules = settings?.attendanceRules ?? DEFAULT_SETTINGS.attendanceRules;

  // Thirty days of history, weekends and holidays skipped (the API refuses an
  // Absent row on those), with a realistic spread of on-time, late and absent days.
  for (let dayOffset = 30; dayOffset >= 1; dayOffset -= 1) {
    const date = dateNDaysAgo(dayOffset);
    if (isNonWorkingDate(date, attendanceRules)) continue;

    for (const [index, employee] of staff.entries()) {
      if (date < employee.joinDate || (employee.exitDate && date > employee.exitDate)) continue;
      const roll = (dayOffset * 7 + index * 13) % 20;
      if (roll === 0) {
        operations.push({
          updateOne: {
            filter: { employee: employee._id, date },
            update: { $setOnInsert: { employee: employee._id, date, status: 'Absent', workHours: 0, checkIn: '', checkOut: '' } },
            upsert: true,
          },
        });
        continue;
      }

      const late = roll < 4;
      const checkInMinutes = late ? 25 + (roll * 3) : (roll % 10);
      const checkIn = `${pad(9 + Math.floor(checkInMinutes / 60))}:${pad(checkInMinutes % 60)}`;
      const workedMinutes = 8 * 60 + ((roll % 5) * 18);
      // A recorded break of 45-75 minutes. Seeded staff are on the default shift, which pays no
      // break, so worked hours are the span minus the whole recorded break (the API's rule).
      const breakMinutes = 45 + ((roll % 3) * 15);
      const endTotal = 9 * 60 + checkInMinutes + workedMinutes + breakMinutes;
      const checkOut = `${pad(Math.floor(endTotal / 60) % 24)}:${pad(endTotal % 60)}`;
      const workHours = Math.round((workedMinutes / 60) * 100) / 100;

      operations.push({
        updateOne: {
          filter: { employee: employee._id, date },
          update: {
            $setOnInsert: {
              employee: employee._id,
              date,
              checkIn,
              checkOut,
              workHours,
              totalBreakMinutes: breakMinutes,
              status: late ? 'Late' : 'Present',
              lateMinutes: late ? checkInMinutes - 15 : 0,
              overtimeHours: workHours > 8 ? Math.round((workHours - 8) * 100) / 100 : 0,
              workLocation: 'Office',
            },
          },
          upsert: true,
        },
      });
    }
  }

  if (operations.length) await AttendanceRecord.bulkWrite(operations, { ordered: false });
  logger.info(`  attendance ...... ${operations.length} records`);
}

/**
 * Cross-department leave fixtures.
 *
 * Deliberately written with leave type CODES, unlike LEAVE_SAMPLES below which
 * still stores display names. That mismatch is the DATA-1 defect; these rows
 * are correct so the migration has both vocabularies to work against, and so
 * adding fixtures now does not enlarge the migration.
 *
 * Spread across departments on purpose: with every fixture in one department,
 * a department-scoping bug is invisible because there is nothing outside the
 * scope to leak.
 */
export const CROSS_DEPARTMENT_LEAVE = [
  { email: 'amara.diallo@company.com', code: 'EL', from: 14, to: 12, status: LEAVE_FINAL_APPROVED, reason: 'Pre-booked family trip.' },
  { email: 'elena.petrova@company.com', code: 'SL', from: 9, to: 8, status: LEAVE_FINAL_APPROVED, reason: 'Seasonal flu, GP note provided.' },
  { email: 'isabelle.dubois@company.com', code: 'COMP', from: -6, to: -6, status: 'Pending', reason: 'Time off in lieu for the quarter-end weekend.' },
  { email: 'yuki.nakamura@company.com', code: 'LOP', from: -15, to: -18, status: LEAVE_FINAL_APPROVED, reason: 'Extended personal leave, unpaid by agreement.' },
  { email: 'zara.hussain@company.com', code: 'EL', from: -3, to: -5, status: 'Pending', reason: 'Short break between hiring cycles.' },
  { email: 'diego.ramirez@company.com', code: 'SL', from: 20, to: 19, status: 'Rejected', reason: 'Retrospective request without certification.' },
];

/*
 * Leave type CODES, not display names.
 *
 * These stored display names, which is the DATA-1 defect: loss of pay,
 * balances and the quota check all match on code, so every name-stored row was
 * invisible to them — an employee was paid in full for unpaid leave and could
 * exceed quota, silently. The seed now writes what every consumer reads.
 */
export const LEAVE_SAMPLES = [
  { email: 'david.kim@company.com', code: 'EL', from: 12, to: 10, status: LEAVE_FINAL_APPROVED, reason: 'Family holiday booked earlier in the year.' },
  { email: 'lucas.moreno@company.com', code: 'SL', from: 6, to: 5, status: LEAVE_FINAL_APPROVED, reason: 'Recovering from flu, doctor advised rest.' },
  { email: 'ethan.wright@company.com', code: 'EL', from: -8, to: -12, status: 'Pending', reason: 'Attending a family wedding out of state.' },
  { email: 'priya.nair@company.com', code: 'COMP', from: 3, to: 3, status: 'Rejected', reason: 'Personal errand.' },
  { email: 'hannah.brooks@company.com', code: 'EL', from: -20, to: -24, status: 'Pending', reason: 'Planned vacation.' },
];

async function seedLeave(employees) {
  const list = [...employees.values()];
  const samples = LEAVE_SAMPLES;

  let created = 0;
  for (const sample of samples) {
    const entry = list.find(({ employee }) => employee.email === sample.email);
    if (!entry) continue;

    const startDate = sample.from >= 0 ? dateNDaysAgo(sample.from) : dateNDaysAgo(sample.from);
    const endDate = sample.to >= 0 ? dateNDaysAgo(sample.to) : dateNDaysAgo(sample.to);

    const exists = await LeaveRequest.findOne({ employee: entry.employee._id, startDate });
    if (exists) continue;

    // Resolved through the same normaliser the API and the migration use, so
    // no write path can invent its own idea of what a leave type is.
    const rule = normaliseLeaveType(sample.code, DEFAULT_SETTINGS.leaveRules);
    if (!rule) continue;

    await LeaveRequest.create({
      employee: entry.employee._id,
      leaveType: rule.code,
      leaveTypeName: rule.name,
      startDate,
      endDate,
      totalDays: Math.max(1, Math.abs(sample.from - sample.to) + 1),
      reason: sample.reason,
      status: sample.status,
      appliedDate: dateNDaysAgo(Math.abs(sample.from) + 5),
      // `role` is required on an approval step. Passing an explicit object
      // replaces the schema default wholesale, so it must be supplied here.
      managerApproval:
        sample.status === 'Approved'
          ? { role: 'Manager', status: 'Approved', approverName: 'Sophia Chen', decidedAt: dateNDaysAgo(Math.abs(sample.from) + 3), comments: 'Approved. Enjoy the time off.' }
          : sample.status === 'Rejected'
            ? { role: 'Manager', status: 'Rejected', approverName: 'Sophia Chen', decidedAt: dateNDaysAgo(Math.abs(sample.from) + 3), comments: 'Team capacity is short that week.' }
            : { role: 'Manager', status: 'Pending' },
      hrApproval:
        sample.status === 'Approved'
          ? { role: 'HR', status: 'Approved', approverName: 'Marcus Sterling', decidedAt: dateNDaysAgo(Math.abs(sample.from) + 2), comments: 'Confirmed by HR.' }
          : { role: 'HR', status: 'Pending' },
      rejectionReason: sample.status === 'Rejected' ? 'Insufficient team coverage for the requested dates.' : '',
    });
    created += 1;
  }
  // Cross-department rows, stored as codes.
  for (const sample of CROSS_DEPARTMENT_LEAVE) {
    const entry = list.find(({ employee }) => employee.email === sample.email);
    if (!entry) continue;

    const startDate = dateNDaysAgo(sample.from);
    if (await LeaveRequest.findOne({ employee: entry.employee._id, startDate })) continue;

    const rule = normaliseLeaveType(sample.code, DEFAULT_SETTINGS.leaveRules);
    if (!rule) continue;

    await LeaveRequest.create({
      employee: entry.employee._id,
      leaveType: rule.code,
      leaveTypeName: rule.name,
      startDate,
      endDate: dateNDaysAgo(sample.to),
      totalDays: Math.max(1, Math.abs(sample.from - sample.to) + 1),
      reason: sample.reason,
      status: sample.status,
      appliedDate: dateNDaysAgo(Math.abs(sample.from) + 6),
      managerApproval: sample.status === 'Pending'
        ? { role: 'Manager', status: 'Pending' }
        // The STEP outcome, which is Approved/Rejected — not the request-level
        // status, whose vocabulary is Pending/Manager Approved/Fully Approved.
        : { role: 'Manager', status: sample.status === 'Rejected' ? 'Rejected' : 'Approved',
            approverName: 'Sophia Chen', decidedAt: dateNDaysAgo(Math.abs(sample.from) + 4) },
      hrApproval: sample.status === LEAVE_FINAL_APPROVED
        ? { role: 'HR', status: 'Approved', approverName: 'Marcus Sterling', decidedAt: dateNDaysAgo(Math.abs(sample.from) + 3) }
        : { role: 'HR', status: 'Pending' },
      rejectionReason: sample.status === 'Rejected' ? 'Medical certification was not supplied.' : '',
    });
    created += 1;
  }

  created += await seedPolicyLeaveExamples(list);
  logger.info(`  leave requests .. ${created}`);
}

/**
 * Two requests that show the year-end and back-dated rules, built by the leave
 * engine exactly as the API would: a request spanning 31 December (charged per
 * leave year) and a back-dated Earned Leave (flagged with the notice rule it
 * skipped). Skipped when the dates fall on no working day.
 */
async function seedPolicyLeaveExamples(list) {
  const settings = await SystemSettings.findOne({ key: 'SYSTEM' }).lean();
  const rules = settings?.attendanceRules ?? DEFAULT_SETTINGS.attendanceRules;
  const weekendDays = rules.weekendDays ?? ['Saturday', 'Sunday'];
  const holidays = rules.holidays ?? [];
  const today = dateNDaysAgo(0);
  const year = Number(today.slice(0, 4));

  // The two most recent working days before today, for the back-dated example.
  const recent = [];
  for (let n = 1; recent.length < 2 && n < 20; n += 1) {
    const d = dateNDaysAgo(n);
    if (!isNonWorkingDate(d, rules)) recent.unshift(d);
  }
  const rule = normaliseLeaveType('EL', DEFAULT_SETTINGS.leaveRules);
  const examples = [
    { email: 'amara.diallo@company.com', startDate: `${year}-12-29`, endDate: `${year + 1}-01-04`, reason: 'Year-end trip home; spans the new year.' },
    { email: 'elena.petrova@company.com', startDate: recent[0], endDate: recent[1], reason: 'Family emergency; applying on return.' },
  ];

  let created = 0;
  for (const example of examples) {
    const entry = list.find(({ employee }) => employee.email === example.email);
    if (!entry || !rule || !example.startDate || !example.endDate) continue;
    if (await LeaveRequest.findOne({ employee: entry.employee._id, startDate: example.startDate })) continue;
    const yearSplit = splitByLeaveYear({ startDate: example.startDate, endDate: example.endDate, weekendDays, holidays });
    const totalDays = yearSplit.reduce((sum, e) => sum + e.days, 0);
    if (!totalDays) continue;
    const backDated = example.startDate < today;
    await LeaveRequest.create({
      employee: entry.employee._id,
      leaveType: rule.code,
      leaveTypeName: rule.name,
      startDate: example.startDate,
      endDate: example.endDate,
      totalDays,
      yearSplit,
      backDated,
      noticeRule: backDated ? noticeRuleText(rule) : null,
      reason: example.reason,
      status: 'Pending',
      appliedDate: today,
      managerApproval: { role: 'Manager', status: 'Pending' },
      hrApproval: { role: 'HR', status: 'Pending' },
    });
    created += 1;
  }
  return created;
}

/** Department names captured during seeding, for enriching payroll rows. */
let departmentNamesById = new Map();
function departmentNameOf(employee) {
  return departmentNamesById.get(String(employee.department)) ?? '';
}

async function seedPayroll(employees) {
  const settings = await SystemSettings.findOne({ key: 'SYSTEM' }).lean();
  const staff = [...employees.values()].filter(({ person }) => (person.salary ?? 0) > 0);

  const configuredBasicPercent = settings?.payrollRules?.basicPercentOfCTC ?? null;
  const FIXTURE_BASIC_PERCENT = 55;
  const seededBasicPercent = configuredBasicPercent ?? FIXTURE_BASIC_PERCENT;
  if (configuredBasicPercent == null) {
    logger.warn(
      `  payrollRules.basicPercentOfCTC is not configured — seeded salary structures use the `
      + `${FIXTURE_BASIC_PERCENT}% FIXTURE split. That is demo data, not the organisation's `
      + `policy, and the salary-structure endpoint will refuse until the real figure is set.`
    );
  }

  let structures = 0;
  for (const { employee, person } of staff) {
    const monthly = Math.round((employee.baseSalary / 12) * 100) / 100;
    /*
     * A boundary fixture pins its own components so it lands exactly on the
     * threshold; everyone else gets the 55/20/8/7/10 split of monthly CTC.
     *
     * `providentFundPercent` is deliberately NOT set here. It used to be left
     * to the schema default of 12, which meant every seeded structure carried a
     * contribution rate nobody had chosen and the engine preferred it over the
     * statutory calculation. PF is statutory now; this field is an exception
     * override and an exception nobody recorded is not an exception.
     */
    /*
     * `basicPercentOfCTC` is a configured policy now (settings > payrollRules),
     * unset by default and refused at the salary-structure endpoint. The seed
     * uses it when it is set. When it is not, it falls back to the 55% FIXTURE
     * split and says so in the log — these are demo employees, and a seed that
     * refused to run would be a worse outcome than one that states plainly
     * that its split is fixture data rather than policy.
     */
    const components = person.structure ?? {
      monthlyBaseSalary: Math.round(monthly * (seededBasicPercent / 100) * 100) / 100,
      hra: Math.round(monthly * 0.2 * 100) / 100,
      transportAllowance: Math.round(monthly * 0.08 * 100) / 100,
      medicalAllowance: Math.round(monthly * 0.07 * 100) / 100,
      specialAllowance: Math.round(monthly * 0.1 * 100) / 100,
    };

    const result = await SalaryStructure.findOneAndUpdate(
      { employee: employee._id },
      {
        $setOnInsert: {
          employee: employee._id,
          annualCTC: employee.baseSalary,
          ...components,
          effectiveDate: employee.joinDate,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    if (result) structures += 1;

    // The raise that makes the ESI mid-period crossing fixture meaningful.
    if (person.midYearRaise) {
      const raise = person.midYearRaise;
      await SalaryHistory.findOneAndUpdate(
        { employee: employee._id, effectiveDate: raise.effectiveDate },
        {
          $setOnInsert: {
            employee: employee._id,
            effectiveDate: raise.effectiveDate,
            previousCTC: raise.previousCTC,
            newCTC: raise.newCTC,
            incrementPercentage: Math.round(((raise.newCTC - raise.previousCTC) / raise.previousCTC) * 1000) / 10,
            reason: raise.reason,
            approvedBy: 'Seed',
          },
        },
        { upsert: true, setDefaultsOnInsert: true }
      );
    }
  }

  /*
   * No payslips while statutory rules are unsigned: the live run refuses the
   * same condition, and a seeded payslip would be a figure nobody could issue.
   */
  const unconfirmed = unconfirmedPayrollStatutoryBlocks();
  if (unconfirmed.length) {
    logger.info(`  salary structs .. ${structures}`);
    logger.warn(`  payslips ........ NOT SEEDED — statutory blocks not signed off: ${unconfirmed.join(', ')}.`);
    logger.warn('    Payroll refuses to run until finance confirms them in config/statutory.india.fy2026-27.js;');
    logger.warn('    run `npm run db:reset` afterwards to add payslips.');
    return { payslips: 0, notSeededReason: 'STATUTORY_UNCONFIRMED', unconfirmed };
  }

  // Two closed cycles plus the current open one.
  const now = new Date();
  const cycles = [-2, -1, 0].map((offset) => {
    const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  });

  let payslips = 0;
  let refusedPayslips = 0;
  let firstRefusal = '';

  /*
   * Statutory history, accumulated as the cycles are generated in order.
   *
   * The engine cannot see prior payslips, and its defaults are wrong for a real
   * run: professional tax paid-to-date defaulting to 0 makes a March balancing
   * month collect the band's whole annual total again, and ESI coverage
   * defaulting to null re-decides eligibility from each month's wages instead
   * of holding it for the contribution period.
   */
  const ptPaidByEmployee = new Map();
  const esiCoverageByEmployee = new Map();

  for (const cycle of cycles) {
    const isClosed = cycle !== cycles[2];
    for (const { employee } of staff) {
      // As in the live run: nothing before joining, and the exit month is settled by Full & Final.
      if (cycle < String(employee.joinDate).slice(0, 7)) continue;
      if (employee.exitDate && cycle >= employee.exitDate.slice(0, 7)) continue;
      const exists = await PayrollRecord.findOne({ employee: employee._id, cycleKey: cycle });
      if (exists) continue;

      const structure = await SalaryStructure.findOne({ employee: employee._id }).lean();

      // The employee document is already in hand from the roster, so there is
      // no reason to re-read it — that was one extra query per employee per
      // cycle. The department is taken from the map built earlier.
      const populated = {
        ...(typeof employee.toObject === 'function' ? employee.toObject() : employee),
        _id: employee._id,
        department: { name: departmentNameOf(employee) },
      };

      const key = String(employee._id);

      /*
       * The engine REFUSES rather than inventing a statutory figure — when the
       * statutory blocks are unconfirmed, or the PF contribution basis is
       * unset, no payslip can be computed for anyone.
       *
       * That is the correct behaviour and the seed must not crash on it. It
       * reports how many were refused and why, so the demo seed still produces
       * a working dataset for every other module.
       */
      let payslip;
      try {
        payslip = calculatePayslip({
          employee: populated,
          structure,
          cycleKey: cycle,
          payrollRules: settings.payrollRules,
          attendanceRules: settings.attendanceRules,
          unpaidLeaveDays: 0,
          unexcusedAbsenceDays: 0,
          approvedOvertimeHours: 0,
          adjustments: [],
          esiCoveredAtPeriodStart: esiCoverageByEmployee.get(key) ?? null,
          professionalTaxPaidToDate: ptPaidByEmployee.get(key) ?? 0,
        });
      } catch (error) {
        if (error?.name !== 'PayrollRefusal') throw error;
        refusedPayslips += 1;
        if (!firstRefusal) firstRefusal = `${error.field} — ${error.reason}`;
        continue;
      }

      ptPaidByEmployee.set(key, (ptPaidByEmployee.get(key) ?? 0) + (payslip.deductions.professionalTax ?? 0));
      // Coverage is established on entry to a contribution period, so only the
      // first payslip in it sets this.
      if (!esiCoverageByEmployee.has(key)) {
        esiCoverageByEmployee.set(
          key,
          Boolean(payslip.calculationBreakdown?.employeeStateInsuranceBasis?.covered)
        );
      }

      await PayrollRecord.create({
        ...payslip,
        employee: employee._id,
        status: isClosed ? 'Paid' : 'Pending',
        isLocked: isClosed,
        lockedAt: isClosed ? new Date().toISOString() : null,
        lockedBy: isClosed ? 'Seed' : '',
        statusAtProcessing: 'Active',
        paymentMethod: 'Bank Transfer',
        paymentDate: `${cycle}-28`,
      });
      payslips += 1;
    }
  }

  logger.info(`  salary structs .. ${structures}`);
  logger.info(`  payslips ........ ${payslips}`);
  if (refusedPayslips) {
    logger.warn(`  payslips refused  ${refusedPayslips} — the statutory engine declined to compute`);
    logger.warn(`    ${firstRefusal}`);
    logger.warn('    Every other module is seeded. Confirm the statutory blocks in');
    logger.warn('    config/statutory.india.fy2026-27.js and set payrollRules.pfContributionBasis,');
    logger.warn('    then run `npm run db:reset` to add payslips.');
  }
}

async function seedPerformance(employees) {
  const year = new Date().getFullYear();
  const cycleName = `${year} Mid-Year Review`;

  await AppraisalCycle.findOneAndUpdate(
    { name: cycleName },
    {
      $setOnInsert: {
        name: cycleName,
        startDate: `${year}-01-01`,
        endDate: `${year}-06-30`,
        status: 'Active',
        description: 'Half-yearly performance and goal review.',
        createdBy: 'Seed',
      },
    },
    { upsert: true, setDefaultsOnInsert: true }
  );

  const targets = [...employees.values()].filter(({ person }) => person.role !== ROLES.GUEST).slice(0, 10);
  let reviews = 0;
  let goals = 0;

  for (const [index, { employee }] of targets.entries()) {
    const rating = Math.round((3.2 + (index % 4) * 0.45) * 100) / 100;

    const existingReview = await PerformanceReview.findOne({ employee: employee._id, cycleName });
    if (!existingReview) {
      await PerformanceReview.create({
        employee: employee._id,
        cycleName,
        reviewerName: 'Sophia Chen',
        reviewerRole: ROLES.DEPARTMENT_MANAGER,
        rating,
        kpis: [
          { title: 'Delivery quality', category: 'Execution', weightage: 40, score: rating, comment: 'Consistently ships work that meets the agreed bar.' },
          { title: 'Collaboration', category: 'Teamwork', weightage: 30, score: Math.min(5, rating + 0.3), comment: 'Communicates clearly across teams.' },
          { title: 'Ownership', category: 'Leadership', weightage: 30, score: Math.max(1, rating - 0.2), comment: 'Takes responsibility for outcomes end to end.' },
        ],
        strengths: ['Reliable delivery', 'Clear written communication'],
        areasOfImprovement: ['Delegate more of the routine work'],
        status: index % 3 === 0 ? 'Completed' : 'In Progress',
        reviewDate: dateNDaysAgo(20 + index),
        managerComments: 'A solid review period with steady contribution across the board.',
      });
      reviews += 1;
    }

    const goalTitle = 'Improve test coverage on owned services';
    const existingGoal = await PerformanceGoal.findOne({ employee: employee._id, title: goalTitle });
    if (!existingGoal) {
      await PerformanceGoal.create({
        employee: employee._id,
        title: goalTitle,
        description: 'Raise automated coverage and reduce regression escapes.',
        category: 'Individual',
        targetDate: `${year}-12-31`,
        progress: 25 + ((index * 17) % 70),
        status: 'In Progress',
        createdBy: 'Seed',
      });
      goals += 1;
    }
  }

  logger.info(`  reviews ......... ${reviews}`);
  logger.info(`  goals ........... ${goals}`);
}

// Categories must come from NOTIFICATION_CATEGORIES, which mirrors the
// frontend's NotificationCategory union exactly. There is no 'system' category.
//
// A notification states something as having happened, so each one is only
// created when the seeded data bears it out. "Payroll cycle closed … disbursed"
// was seeded even when the engine refused every payslip (statutory blocks
// unsigned), and a Saturday maintenance window nobody scheduled was announced.
export const NOTIFICATION_SAMPLES = [
  { title: 'Appraisal cycle active', message: 'The mid-year review cycle is active. Open Performance to see your review and goals.', category: 'performance', priority: 'high' },
];
/** Seeded by earlier builds; claims the data does not support, removed on re-seed. */
export const RETIRED_NOTIFICATION_TITLES = ['Payroll cycle closed', 'Annual appraisal window open', 'Scheduled maintenance'];

/** The payroll notification, only when a cycle was actually paid in the seeded data. */
export async function payrollNotification() {
  const paid = await PayrollRecord.findOne({ status: 'Paid' }).sort({ cycleKey: -1 }).select('cycleKey payrollCycle').lean();
  if (!paid) return null;
  const label = paid.payrollCycle || paid.cycleKey;
  const count = await PayrollRecord.countDocuments({ status: 'Paid', cycleKey: paid.cycleKey });
  return {
    title: `Payroll paid for ${label}`,
    message: `Payslips for ${label} are paid and locked (${count} employee${count === 1 ? '' : 's'}).`,
    category: 'payroll',
    priority: 'medium',
  };
}

async function seedNotifications() {
  await Notification.deleteMany({ title: { $in: RETIRED_NOTIFICATION_TITLES }, 'sender.name': 'System' });
  const payroll = await payrollNotification();
  const samples = [...(payroll ? [payroll] : []), ...NOTIFICATION_SAMPLES];
  if (!payroll) logger.info('  notifications ... no payroll notice: no seeded cycle was paid');

  let created = 0;
  for (const sample of samples) {
    const exists = await Notification.findOne({ title: sample.title });
    if (exists) continue;
    await Notification.create({ ...sample, recipient: null, targetRoles: [], sender: { name: 'System', role: ROLES.SUPER_ADMIN } });
    created += 1;
  }
  logger.info(`  notifications ... ${created}`);
}

async function seedCertificatesAndTrainees(departments) {
  const template = {
    name: 'Standard Experience Certificate',
    type: 'Experience',
    description: 'Confirms employment dates and role for a departing or current employee.',
    body:
      'This is to certify that {{employeeName}} (Employee ID {{employeeCode}}) has been employed with {{companyName}} ' +
      'as {{designation}} in the {{department}} department since {{joinDate}}.\n\n' +
      'During their tenure, their conduct and performance have been satisfactory.\n\n' +
      'Issued on {{issueDate}}.',
    variables: ['employeeName', 'employeeCode', 'companyName', 'designation', 'department', 'joinDate', 'issueDate'],
    createdByName: 'Seed',
  };
  /*
   * An offer-letter template, written in the TRAINEE vocabulary.
   *
   * Not a copy of the experience template with the names swapped: a trainee has
   * no employee code and no designation, so a template using those placeholders
   * would be refused at issue with every one of them listed. That refusal is the
   * design working, and this template is what it looks like to satisfy it.
   */
  const offerTemplate = {
    name: 'Internship Offer Letter',
    type: 'Internship Offer',
    description: 'Offer of an internship placement, issued to a trainee before the placement begins.',
    body:
      'Dear {{fullName}},\n\n'
      + 'We are pleased to offer you a place on the {{programme}} internship at {{companyName}}, '
      + 'running for {{duration}} from {{startDate}}.\n\n'
      + 'Your mentor for the placement will be {{mentorName}}.\n\n'
      + 'Issued on {{issueDate}}.',
    variables: ['fullName', 'programme', 'companyName', 'duration', 'startDate', 'mentorName', 'issueDate'],
    createdByName: 'Seed',
  };

  for (const tmpl of [template, offerTemplate]) {
    await CertificateTemplate.findOneAndUpdate({ name: tmpl.name }, { $setOnInsert: tmpl }, { upsert: true, setDefaultsOnInsert: true });
  }

  const batchName = `Summer ${new Date().getFullYear()} Engineering Cohort`;
  const batch = await TraineeBatch.findOneAndUpdate(
    { name: batchName },
    {
      $setOnInsert: {
        name: batchName,
        code: 'SEC-01',
        startDate: dateNDaysAgo(60),
        endDate: dateNDaysAgo(-30),
        mentorName: 'Lucas Moreno',
        department: departments.get('Engineering')._id,
        capacity: 12,
        status: 'Ongoing',
        description: 'Twelve-week engineering internship programme.',
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  const trainees = [
    {
      fullName: 'Aditi Sharma',
      email: 'aditi.sharma@intern.com',
      phone: '9876543210',
      college: 'State Institute of Technology',
      qualification: 'B.Tech Computer Science',
      track: 'Software Engineering',
    },
    {
      fullName: 'Ben Carter',
      email: 'ben.carter@intern.com',
      phone: '9812345678',
      college: 'Northfield University',
      qualification: 'BSc Software Engineering',
      track: 'Platform Engineering',
    },
  ];

  let created = 0;
  for (const trainee of trainees) {
    const exists = await Trainee.findOne({ email: trainee.email });
    if (exists) continue;
    await Trainee.create({
      ...trainee,
      batch: batch._id,
      department: departments.get('Engineering')._id,
      joinDate: dateNDaysAgo(60),
      /* An end date, because `duration` on an offer letter is derived from the
       * pair and a missing one refuses the issue rather than guessing. */
      endDate: dateNDaysAgo(-30),
      mentorName: 'Lucas Moreno',
      stipend: 2000,
      status: 'In Training',
    });
    created += 1;
  }

  logger.info(`  templates ....... 2`);
  logger.info(`  trainees ........ ${created}`);
}


/**
 * Validates every seed dataset against its schema before a single write.
 *
 * Without this, an invalid value surfaces only when its step is reached — up to
 * a minute into a run, after thousands of documents have already been written,
 * and reported as a bare Mongoose error with no indication of which record was
 * at fault. This reports every problem at once, names the offending record, and
 * exits before touching the database.
 */

/**
 * Overtime and attendance-correction requests across all three states, so the
 * approval queues, filters and decision flows all have something to act on.
 */
/** Rotates through departments so fixtures never cluster in one of them. */
function pickAcrossDepartments(staff, index) {
  const byDepartment = new Map();
  for (const employee of staff) {
    const key = String(employee.department);
    if (!byDepartment.has(key)) byDepartment.set(key, []);
    byDepartment.get(key).push(employee);
  }
  const groups = [...byDepartment.values()];
  const group = groups[index % groups.length];
  return group[Math.floor(index / groups.length) % group.length];
}

async function seedAttendanceRequests(employees) {
  const staff = [...employees.values()].map(({ employee }) => employee);
  let overtime = 0;
  let corrections = 0;

  const overtimeSamples = [
    { offset: 4, hours: 2.5, status: 'Approved', reason: 'Production release window ran late.' },
    { offset: 7, hours: 3, status: 'Approved', reason: 'Quarter-end reconciliation.' },
    { offset: 2, hours: 1.5, status: 'Pending', reason: 'Customer escalation follow-up.' },
    { offset: 9, hours: 4, status: 'Pending', reason: 'Migration cutover support.' },
    { offset: 12, hours: 2, status: 'Rejected', reason: 'Optional evening work, not pre-approved.' },
  ];

  for (const [index, sample] of overtimeSamples.entries()) {
    // Picked from distinct departments so a department-scoping regression has
    // records outside the scope to leak.
    const employee = pickAcrossDepartments(staff, index);
    const date = dateNDaysAgo(sample.offset);
    if (await OvertimeRequest.findOne({ employee: employee._id, date })) continue;

    await OvertimeRequest.create({
      employee: employee._id,
      date,
      hours: sample.hours,
      // Same shape the decision endpoint writes: the reviewer's note is appended to the reason.
      reason: sample.status === 'Rejected'
        ? `${sample.reason}\n\nReviewer note: Please seek approval before working extra hours.`
        : sample.reason,
      status: sample.status,
      approverName: sample.status === 'Pending' ? '' : 'Marcus Sterling',
      decidedAt: sample.status === 'Pending' ? null : new Date(`${dateNDaysAgo(sample.offset - 1)}T11:00:00+05:30`),
    });
    overtime += 1;
  }

  const correctionSamples = [
    { offset: 5, status: 'Pending', reason: 'Badge reader failed at the north entrance.' },
    { offset: 8, status: 'Approved', reason: 'Forgot to clock out before leaving for a client visit.' },
    { offset: 11, status: 'Rejected', reason: 'Requested change is not supported by the access log.' },
  ];

  for (const [index, sample] of correctionSamples.entries()) {
    const employee = pickAcrossDepartments(staff, index + 1);
    const date = dateNDaysAgo(sample.offset);
    if (await AttendanceCorrectionRequest.findOne({ employee: employee._id, date })) continue;

    await AttendanceCorrectionRequest.create({
      employee: employee._id,
      date,
      requestedCheckIn: '09:00',
      requestedCheckOut: '18:00',
      reason: sample.reason,
      status: sample.status,
      approverName: sample.status === 'Pending' ? '' : 'Marcus Sterling',
      decidedAt: sample.status === 'Pending' ? null : new Date(`${dateNDaysAgo(sample.offset - 1)}T11:00:00+05:30`),
      comment: sample.status === 'Rejected' ? 'The access log shows no entry at that time.' : '',
    });
    corrections += 1;
  }

  logger.info(`  overtime ........ ${overtime}`);
  logger.info(`  corrections ..... ${corrections}`);
}

/** Bonuses and deductions for the open cycle, so the adjustments screen is populated. */
async function seedAdjustments(employees) {
  const staff = [...employees.values()].filter(({ person }) => (person.salary ?? 0) > 0);
  const cycle = currentMonthKey();

  const samples = [
    { type: 'Bonus', category: 'Performance Bonus', amount: 2500, reason: 'Exceeded quarterly delivery targets.' },
    { type: 'Bonus', category: 'Spot Award', amount: 750, reason: 'Resolved a customer-facing incident out of hours.' },
    { type: 'Bonus', category: 'Commission', amount: 3200, reason: 'Closed three enterprise accounts.' },
    { type: 'Deduction', category: 'Equipment Adjustment', amount: 400, reason: 'Replacement laptop charger and dock.' },
    { type: 'Deduction', category: 'Loan Repayment', amount: 600, reason: 'Scheduled instalment against a staff loan.' },
  ];

  let created = 0;
  for (const [index, sample] of samples.entries()) {
    const { employee } = staff[(index * 4) % staff.length];
    if (await BonusDeduction.findOne({ employee: employee._id, payrollCycle: cycle, category: sample.category })) continue;

    await BonusDeduction.create({
      employee: employee._id,
      type: sample.type,
      category: sample.category,
      amount: sample.amount,
      payrollCycle: cycle,
      reason: sample.reason,
      status: 'Approved',
      createdBy: 'Rachel Green',
    });
    created += 1;
  }
  logger.info(`  adjustments ..... ${created}`);
}

/** Continuous feedback and promotion history for the performance module. */
async function seedFeedbackAndPromotions(employees) {
  const staff = [...employees.values()].filter(({ person }) => person.role !== ROLES.GUEST);

  const feedbackSamples = [
    { type: 'Praise', message: 'Ran the incident bridge calmly and kept everyone informed throughout.', tags: ['Leadership', 'Communication'] },
    { type: 'Praise', message: 'The onboarding guide they wrote has cut ramp-up time noticeably.', tags: ['Documentation'] },
    { type: 'Constructive', message: 'Estimates on the last two tickets slipped; worth breaking work down further.', tags: ['Planning'] },
    { type: 'Peer Review', message: 'Reliable reviewer — catches edge cases the rest of us miss.', tags: ['Technical Excellence'] },
    { type: 'Praise', message: 'Stepped in to cover the release while the owner was on leave.', tags: ['Teamwork'] },
  ];

  let feedback = 0;
  for (const [index, sample] of feedbackSamples.entries()) {
    const { employee } = staff[(index * 3) % staff.length];
    if (await ContinuousFeedback.findOne({ employee: employee._id, message: sample.message })) continue;

    await ContinuousFeedback.create({
      employee: employee._id,
      type: sample.type,
      message: sample.message,
      tags: sample.tags,
      authorName: 'Sophia Chen',
      authorRole: ROLES.DEPARTMENT_MANAGER,
      date: dateNDaysAgo(10 + index * 4),
    });
    feedback += 1;
  }

  const promotionSamples = [
    { email: 'lucas.moreno@company.com', to: 'Engineering Manager', from: 'L4', toGrade: 'L5', impact: 18000 },
    { email: 'priya.nair@company.com', to: 'Team Lead', from: 'L3', toGrade: 'L4', impact: 12000 },
  ];

  let promotions = 0;
  for (const sample of promotionSamples) {
    const entry = [...employees.values()].find(({ employee }) => employee.email === sample.email);
    if (!entry) continue;
    if (await PromotionRecord.findOne({ employee: entry.employee._id, newDesignation: sample.to })) continue;

    await PromotionRecord.create({
      employee: entry.employee._id,
      previousDesignation: entry.employee.designation,
      newDesignation: sample.to,
      previousGrade: sample.from,
      newGrade: sample.toGrade,
      effectiveDate: dateNDaysAgo(45),
      justification: 'Consistently operating above the current level for two review cycles.',
      salaryImpact: sample.impact,
      approvedBy: 'Marcus Sterling',
    });
    promotions += 1;
  }

  logger.info(`  feedback ........ ${feedback}`);
  logger.info(`  promotions ...... ${promotions}`);
}

/** Issued certificates, so the certificate history screen is not empty. */
async function seedIssuedCertificates(employees) {
  const template = await CertificateTemplate.findOne({ type: 'Experience' });
  if (!template) return;

  const settings = await SystemSettings.findOne({ key: 'SYSTEM' }).lean();
  const targets = [...employees.values()].filter(({ person }) => person.role !== ROLES.GUEST).slice(0, 4);

  let issued = 0;
  for (const [index, { employee }] of targets.entries()) {
    const number = `CERT-${new Date().getFullYear()}-${String(index + 1).padStart(5, '0')}`;
    if (await CertificateLog.findOne({ certificateNumber: number })) continue;

    const fullName = `${employee.firstName} ${employee.lastName}`;
    await CertificateLog.create({
      certificateNumber: number,
      // Unguessable, and separate from the readable number — see the model.
      verificationToken: crypto.randomBytes(16).toString('base64url'),
      template: template._id,
      templateName: template.name,
      subjectType: 'Employee',
      subjectId: employee._id,
      subjectName: fullName,
      employee: employee._id,
      type: template.type,
      issuedByName: 'Marcus Sterling',
      issuedDate: dateNDaysAgo(20 + index * 5),
      status: index === 3 ? 'Revoked' : 'Valid',
      revokedReason: index === 3 ? 'Superseded by a corrected certificate.' : '',
      renderedBody:
        `This is to certify that ${fullName} (Employee ID ${employee.employeeCode}) has been employed with ` +
        `${settings.organization.companyName} as ${employee.designation} since ${employee.joinDate}.`,
      /*
       * WITHOUT THIS, EVERY SEEDED CERTIFICATE VERIFIES AS A BLANK CREDENTIAL.
       *
       * The public verification route reads `publicRecord` and joins nothing —
       * deliberately, so it cannot leak a field from the subject's record. The
       * price of that is that a row written without the block has nothing to
       * publish, and the page renders a valid credential belonging to nobody
       * with no indication that anything is wrong. The issue endpoint fills it;
       * a direct `create()` like this one has to as well.
       */
      publicRecord: {
        name: fullName,
        programme: employee.designation,
        duration: '',
        organisation: settings.organization.companyName,
      },
    });
    issued += 1;
  }
  logger.info(`  certificates .... ${issued}`);
}

/** Saved and scheduled report definitions. */
async function seedReports() {
  // Reports are owned by their creator; without an owner a private template is
  // invisible to everyone, including the account that supposedly created it.
  const owner = await User.findOne({ email: 'eleanor.vance@company.com' }).lean();
  const saved = [
    { name: 'Monthly Payroll Summary', reportType: 'payroll', description: 'Gross, net and tax by cycle.', isShared: true },
    { name: 'Department Attendance Overview', reportType: 'attendance', description: 'Presence and late arrivals by department.', isShared: true },
    { name: 'Leave Utilisation by Type', reportType: 'leave', description: 'Approved days grouped by leave type.', isShared: false },
  ];

  let savedCount = 0;
  for (const report of saved) {
    if (await SavedReport.findOne({ name: report.name })) continue;
    await SavedReport.create({ ...report, filters: {}, columns: [], createdBy: owner?._id ?? null, createdByName: 'Eleanor Vance' });
    savedCount += 1;
  }

  const scheduled = [
    { name: 'Weekly Attendance Brief', reportType: 'attendance', frequency: 'Weekly', dayOfWeek: 'Monday', timeOfDay: '08:00', recipients: ['marcus.sterling@company.com'] },
    { name: 'Monthly Payroll Digest', reportType: 'payroll', frequency: 'Monthly', dayOfMonth: 1, timeOfDay: '07:00', recipients: ['rachel.green@company.com', 'eleanor.vance@company.com'] },
  ];

  let scheduledCount = 0;
  for (const report of scheduled) {
    if (await ScheduledReport.findOne({ name: report.name })) continue;
    await ScheduledReport.create({ ...report, format: 'XLSX', filters: {}, isActive: true, createdBy: owner?._id ?? null, createdByName: 'Eleanor Vance' });
    scheduledCount += 1;
  }

  logger.info(`  saved reports ... ${savedCount}`);
  logger.info(`  schedules ....... ${scheduledCount}`);
}

/**
 * What the demo loader did, recorded as such. The audit trail is evidence, so
 * it never claims an action a person did not take: each row is the System
 * actor stating what was loaded, with the real count.
 */
async function seedAuditTrail() {
  const loaded = [
    ['Employees', 'Employee', 'employee(s) with their sign-in accounts'],
    ['Departments', 'Department', 'department(s)'],
    ['Attendance', 'AttendanceRecord', 'attendance record(s)'],
    ['Leave', 'LeaveRequest', 'leave request(s)'],
    ['Payroll', 'PayrollRecord', 'payslip(s)'],
    ['Performance', 'PerformanceReview', 'performance review(s)'],
    ['Certificates', 'CertificateLog', 'issued certificate(s)'],
    ['Projects', 'Project', 'project(s)'],
  ];
  let created = 0;
  for (const [module, modelName, noun] of loaded) {
    const Model = mongoose.models[modelName];
    const count = Model ? await Model.countDocuments({}) : 0;
    if (!count) continue;
    const description = `Demo data: loaded ${count} ${noun}.`;
    if (await AuditLog.exists({ action: 'system.demo_data_loaded', module })) continue;
    await AuditLog.create({
      action: 'system.demo_data_loaded', module, actorName: 'System (demo data)', actorRole: '',
      entityType: modelName, description, severity: 'info',
    });
    created += 1;
  }
  logger.info(`  audit entries ... ${created}`);
}

async function preflight() {
  const problems = [];

  const validate = (Model, payload, label) => {
    const err = new Model(payload).validateSync();
    if (err) {
      Object.entries(err.errors).forEach(([path, detail]) => {
        problems.push(`${label} → ${path}: ${detail.message}`);
      });
    }
  };

  const fakeId = new mongoose.Types.ObjectId();

  DEPARTMENTS.forEach((d) => validate(Department, { ...d, status: 'Active' }, `Department "${d.name}"`));
  DESIGNATIONS.forEach((d) => validate(Designation, {
    title: d.title, code: d.code, level: d.level, department: fakeId,
    minSalary: d.minSalary, maxSalary: d.maxSalary, status: 'Active',
  }, `Designation "${d.title}"`));
  SHIFTS.forEach((sh) => validate(Shift, sh, `Shift "${sh.name}"`));
  NOTIFICATION_SAMPLES.forEach((n) => validate(Notification, {
    ...n, recipient: null, targetRoles: [], sender: { name: 'System', role: ROLES.SUPER_ADMIN },
  }, `Notification "${n.title}"`));

  [...PEOPLE, ...EXTRA_STAFF.map((p) => ({ ...p, email: `${p.first.toLowerCase()}.${p.last.toLowerCase()}@company.com` }))]
    .forEach((p, i) => validate(Employee, {
      employeeCode: `EMP-${1001 + i}`, firstName: p.first, lastName: p.last, email: p.email,
      department: fakeId, designation: p.designation, employmentType: 'Full-Time',
      status: 'Active', joinDate: p.joinDate, baseSalary: p.salary,
    }, `Employee "${p.first} ${p.last}"`));

  PEOPLE.forEach((p) => validate(User, {
    name: `${p.first} ${p.last}`, email: p.email, password: PASSWORD,
    role: p.role, employeeId: fakeId, isActive: true,
  }, `User "${p.email}"`));

  // Cross-reference: a leave type not present in settings would create requests
  // that no rule matches, silently breaking balances rather than erroring.
  /*
   * Validated against CODES. This checked `t.name` — the opposite vocabulary
   * from the one the data was stored in — so it passed on rows that were wrong,
   * which is how the defect survived a validation system built to catch exactly
   * this kind of error.
   */
  const configuredCodes = new Set(DEFAULT_SETTINGS.leaveRules.leaveTypes.map((t) => t.code));
  [...LEAVE_SAMPLES, ...CROSS_DEPARTMENT_LEAVE].forEach((sample) => {
    if (!configuredCodes.has(sample.code)) {
      problems.push(
        `Leave sample for ${sample.email} → leaveType: "${sample.code}" is not a configured leave type code. ` +
        `Configured: ${[...configuredCodes].join(', ')}`
      );
    }
  });

  // Unique fields must be populated, or several rows index as null and collide.
  const uniqueChecks = [
    [DEPARTMENTS, 'code', 'Department'], [DEPARTMENTS, 'name', 'Department'],
    [DESIGNATIONS, 'title', 'Designation'], [SHIFTS, 'code', 'Shift'],
    [PEOPLE, 'email', 'User'],
  ];
  uniqueChecks.forEach(([rows, field, label]) => {
    const values = rows.map((r) => r[field]);
    const unset = values.filter((v) => v === undefined || v === null || v === '').length;
    const dupes = [...new Set(values.filter((v, i) => values.indexOf(v) !== i))];
    if (unset > 1) problems.push(`${label}.${field}: ${unset} records leave it unset — they will collide on a null unique index.`);
    if (dupes.length) problems.push(`${label}.${field}: duplicate value(s) ${dupes.join(', ')}.`);
  });

  if (problems.length) {
    logger.error(`Pre-flight found ${problems.length} problem(s). Nothing was written.`);
    problems.forEach((p) => logger.error(`  - ${p}`));
    logger.error('');
    logger.error(`This build is ${SEED_BUILD}. If a problem above looks like one that was already`);
    logger.error('fixed, the running copy of src/seed/seed.js is stale — replace the whole folder.');
    throw new Error(`Seed pre-flight failed with ${problems.length} problem(s).`);
  }

  logger.info('  pre-flight ...... all datasets valid');
}

/** Row counts per model, for the closing report. Enumerated from the registry. */
async function collectionCounts() {
  const out = [];
  for (const [name, Model] of Object.entries(mongoose.models)) {
    const count = await Model.countDocuments({});
    if (count > 0) out.push({ name, count });
  }
  return out.sort((a, b) => b.count - a.count);
}

/** Loads the demo data onto a set-up database (settings and roles exist). */
export async function loadDemoData() {
  logger.info(`Loading the demo organisation (build ${SEED_BUILD})...`);
  await preflight();
  const departments = await seedDepartments();
  await seedDesignations(departments);
  const employees = await seedEmployeesAndUsers(departments);
  await seedShifts();
  await seedAttendance(employees);
  await seedLeave(employees);
  await seedPayroll(employees);
  await seedPerformance(employees);
  await seedNotifications();
  await seedCertificatesAndTrainees(departments);
  await seedAttendanceRequests(employees);
  await seedAdjustments(employees);
  await seedFeedbackAndPromotions(employees);
  await seedIssuedCertificates(employees);
  await seedReports();
  await seedProjects(employees);
  await seedAuditTrail();
  return seedEmployeeCodeCounter();
}

/**
 * db:setup (admin optional) then the demo data, on whatever database the
 * models are bound to. The suites call this on the in-memory store, often with
 * test-only settings (a PF basis chosen), so the setup invariants about the
 * shipped defaults are reported by the commands, not here.
 */
export async function setupAndLoadDemo() {
  printSetupSummary(await setupDatabase({ admin: 'optional' }));
  return loadDemoData();
}

/** Models db:setup writes; anything else holding rows means the database is in use. */
const SETUP_MODELS = new Set(['Role', 'SystemSettings', 'MigrationState', 'AuditLog', 'Counter', 'Session', 'LoginAttempt']);

/** Why the demo cannot be loaded onto this database without --reset. */
export async function demoRefusals() {
  const problems = [];
  const { MigrationState } = await import('../models/migrationState.model.js');
  if (!(await MigrationState.exists({ migrationId: SETUP_RECORD_ID }))) {
    problems.push('This database has not been set up. Run `npm run db:setup` first, or `npm run db:reset` to drop it and start over.');
  }
  const inUse = [];
  for (const [name, Model] of Object.entries(mongoose.models)) {
    if (SETUP_MODELS.has(name)) continue;
    const filter = name === 'User' ? { role: { $ne: ROLES.SUPER_ADMIN } } : {};
    const count = await Model.countDocuments(filter);
    if (count) inUse.push(`${name}=${count}`);
  }
  if (inUse.length) {
    problems.push(`The database already holds data (${inUse.join(', ')}). Demo data is loaded only onto an empty, set-up database; `
      + '`npm run db:reset` drops it first (development and test only).');
  }
  return problems;
}

/** The CLI: `node src/seed/seed.js [--reset]`. */
export async function run({ argv = process.argv } = {}) {
  const refusals = seedRefusals();
  if (refusals.length) {
    logger.error('Refusing to load demo data. It creates a demo organisation and accounts with a shared password.');
    refusals.forEach((line) => logger.error(`  - ${line}`));
    process.exit(1);
    return;
  }

  const reset = argv.includes('--reset');
  await connectDatabase({ autoIndex: false, autoCreate: false });
  if (reset) {
    announceTarget('ABOUT TO DROP AND RECREATE THIS DATABASE (db:reset)', env.mongoUri, env.nodeEnv);
    await dropConnectedDatabase();
    logger.info('  database dropped');
    await setupAndReport({ admin: 'optional' });
  } else {
    announceTarget('LOADING DEMO DATA (db:seed:demo)', env.mongoUri, env.nodeEnv);
    const problems = await demoRefusals();
    if (problems.length) {
      problems.forEach((line) => logger.error(`  - ${line}`));
      throw new Error('Refusing to load demo data; nothing was written.');
    }
  }

  const preexisting = await snapshotRowIds();
  const counters = await loadDemoData();
  logger.info('');
  reportInvariants(await verifyDemo({ preexisting }), { label: 'db:seed:demo' });
  logger.info(`  rows: ${(await collectionCounts()).map((c) => `${c.name}=${c.count}`).join(', ')}`);
  logger.info(`  counters: ${counters.counters.map((c) => `${c.prefix}=${c.seq}`).join(', ')}`);

  logger.info('');
  logger.info('Demo data loaded. Demo accounts (all share the same password'
    + (SEED_MUST_CHANGE_PASSWORD ? ', which must be changed at first sign-in):' : '):'));
  logger.info(`  password: ${PASSWORD}`);
  for (const person of PEOPLE) {
    logger.info(`  ${person.email.padEnd(32)} ${person.role}`);
  }

  await disconnectDatabase();
  process.exit(0);
}

// Only run when invoked directly. Importing this module (as the suites do) must not touch the database.
const invokedDirectly = process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('/seed/seed.js');

if (invokedDirectly) {
  run().catch(async (error) => {
    logger.error(`Demo seed failed: ${error.stack || error.message}`);
    await disconnectDatabase().catch(() => {});
    process.exit(1);
  });
}
