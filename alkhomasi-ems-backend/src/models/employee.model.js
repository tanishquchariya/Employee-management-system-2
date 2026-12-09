import mongoose from 'mongoose';
import {
  PAN_PATTERN, UAN_PATTERN, ESIC_PATTERN, IFSC_PATTERN,
  PIN_CODE_PATTERN, AADHAAR_LAST4_PATTERN,
} from '../utils/indianIdentifiers.js';
import { toJSONPlugin } from './plugins.js';

export const EMPLOYMENT_TYPES = ['Full-Time', 'Part-Time', 'Contract', 'Intern'];
/*
 * Employment status. `On Leave` is long leave only (maternity, sabbatical);
 * daily leave lives in the leave module. `Notice Period` is resigned but still
 * working and paid. `Separated` is terminal — a rehire is a new record.
 * Probation is a flag (`isProbation`), not a status; project allocation is
 * `allocationStatus`, separate from both.
 */
export const EMPLOYMENT_STATUSES = ['Active', 'On Leave', 'Notice Period', 'Separated'];
export const SEPARATED = 'Separated';
export const NOTICE_PERIOD = 'Notice Period';
export const SEPARATION_REASONS = ['Resigned', 'Terminated', 'Absconded', 'Retired'];
export const ALLOCATION_STATUSES = ['Allocated', 'Bench'];

const emergencyContactSchema = new mongoose.Schema(
  {
    name: { type: String, default: '' },
    relationship: { type: String, default: '' },
    phone: { type: String, default: '' },
    alternatePhone: { type: String, default: '' },
    address: { type: String, default: '' },
  },
  { _id: false }
);

export const DOCUMENT_CATEGORIES = Object.freeze([
  'Identity', 'Contract', 'Tax & Financial', 'Certification', 'Medical', 'Other',
]);

/*
 * A stored file: every field below is written from the upload itself, so none
 * carries a default. A record without `storageKey` is a legacy reference-only
 * entry; its old fields stay readable and no default fills in what it lacks.
 */
const documentSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    name: { type: String, required: true },
    category: { type: String, enum: DOCUMENT_CATEGORIES },
    storageKey: { type: String },
    originalName: { type: String },
    mimeType: { type: String },
    sizeBytes: { type: Number, min: 0 },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    uploadedByName: { type: String },
    uploadedAt: { type: Date },
    // Legacy reference-only fields. Read, never written by new uploads.
    type: { type: String },
    uploadDate: { type: String },
    size: { type: String },
    url: { type: String },
  },
  { _id: false }
);

const timelineSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    title: { type: String, required: true },
    date: { type: String, required: true },
    category: {
      type: String,
      enum: ['onboarding', 'promotion', 'payroll', 'document', 'appraisal', 'general'],
      default: 'general',
    },
    description: { type: String, default: '' },
    author: { type: String, default: 'System' },
  },
  { _id: false }
);

const employeeSchema = new mongoose.Schema(
  {
    employeeCode: { type: String, required: true, unique: true, trim: true, uppercase: true },
    firstName: { type: String, required: [true, 'First name is required'], trim: true, maxlength: 60 },
    lastName: { type: String, required: [true, 'Last name is required'], trim: true, maxlength: 60 },
    // Unique among current (non-separated) employees only — see the partial
    // index below, which lets a separated person be rehired under the same email.
    email: {
      type: String,
      required: [true, 'Email is required'],
      lowercase: true,
      trim: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Please supply a valid email address'],
    },
    phone: { type: String, default: '' },
    /*
     * The object-storage key for the employee's photograph. The ONLY photograph
     * field on this record.
     *
     * ─────────────────────────────────────────────────────────────────────
     * THERE WAS A SECOND ONE — `avatar: String` — AND IT IS GONE.
     *
     * It held whatever string a client sent, and three kinds arrived: a
     * `blob:` handle from a control that never uploaded the file (dead outside
     * the tab that made it), an arbitrary remote URL that every viewer of the
     * directory then fetched, and a ~500-byte generated SVG initials tile that
     * the client already derives from the name for free. None of the three was
     * a photograph, and all three were selected by every employee list query.
     *
     * Removing the path rather than emptying it is deliberate. With
     * `strict: true` Mongoose will not write an undeclared path and will not
     * return one, so the field cannot come back by accident — the same
     * mechanism that has silently DROPPED four intended writes in this
     * codebase, used on purpose. Any value left in an existing document stays
     * in MongoDB, unread; see the counting query in the runbook. On a fresh
     * install there is nothing there at all.
     * ─────────────────────────────────────────────────────────────────────
     */
    avatarKey: { type: String, default: '' },

    department: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    designation: { type: String, required: true, trim: true },
    employmentType: { type: String, enum: EMPLOYMENT_TYPES, default: 'Full-Time', index: true },
    status: { type: String, enum: EMPLOYMENT_STATUSES, default: 'Active', index: true },

    joinDate: { type: String, required: true },
    /** Last working day: actual once Separated, expected during Notice Period. */
    exitDate: { type: String, default: null },
    /*
     * Separation and notice. Which of these are required depends on `status`;
     * the rules live in modules/employees/employmentState.js and are enforced
     * by the service, never filled in with a guess.
     */
    separationReason: { type: String, enum: [...SEPARATION_REASONS, null], default: null },
    /** The date notice was given. */
    resignationDate: { type: String, default: null },
    /** Per-employee notice period in days; null means the organisation default applies. */
    noticePeriodDays: { type: Number, default: null, min: 0, max: 365 },

    isProbation: { type: Boolean, default: false },
    probationEndDate: { type: String, default: null },
    confirmationDate: { type: String, default: null },

    /*
     * Project allocation, DERIVED from project assignments (modules/projects/allocation.js):
     * Allocated while an assignment on an Active project covers today, else Bench;
     * null for Separated employees. Never written from a request. Ignored by payroll.
     */
    allocationStatus: { type: String, enum: [...ALLOCATION_STATUSES, null], default: null },
    /** The IST day allocationStatus was last derived on. */
    allocationComputedOn: { type: String, default: null },
    /** Bumped inside an assignment write's transaction so concurrent writes for one employee conflict. */
    allocationRevision: { type: Number, default: 0, select: false },
    /** Pre-015 manual allocation, kept so `015 --revert` can restore it. Never read by the app. */
    allocationMigrationBackup: { type: String, default: undefined, select: false },

    /** Pre-012 status, kept so `012 --revert` can restore it. Never read by the app. */
    statusMigrationBackup: { type: String, default: undefined, select: false },
    dateOfBirth: { type: String, default: '' },
    // Not recorded is null, never an assumed 'Other'.
    gender: { type: String, enum: ['Male', 'Female', 'Other'], default: null },
    location: { type: String, default: '' },
    address: { type: String, default: '' },
    city: { type: String, default: '' },
    state: { type: String, default: '' },
    // Indian PIN code, six digits. Replaces the US-shaped zip code.
    pinCode: { type: String, default: '', trim: true,
      match: [PIN_CODE_PATTERN, 'PIN code must be 6 digits.'] },

    manager: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null, index: true },

    // Compensation is projected out of list responses unless the caller holds
    // employees.view_salary — see the employee service's field projection.
    baseSalary: { type: Number, default: 0, min: 0 },
    /*
     * Payroll runs monthly only: the API accepts only Monthly and migration 024
     * moves stored values. The enum stays broad ON PURPOSE: Mongoose validates
     * every loaded path on save(), so narrowing it would make any save of a
     * not-yet-migrated record (a status change, a document upload) throw.
     */
    payFrequency: { type: String, enum: ['Monthly', 'Bi-Weekly', 'Weekly'], default: 'Monthly' },
    bankName: { type: String, default: '' },
    accountNumber: { type: String, default: '' },

    /*
     * Indian statutory identifiers.
     *
     * All nullable: employees already on file predate these fields, and a
     * required column would make every legacy record unsaveable. New hires are
     * required to supply them by the create validation, so the gap closes
     * going forward without breaking what exists.
     *
     * `taxFilingStatus` (a US filing status) and `routingNumber` were removed —
     * neither has meaning here, and IFSC replaces the latter.
     */
    ifsc: { type: String, default: '', uppercase: true, trim: true,
      match: [IFSC_PATTERN, 'IFSC must be 4 letters, a 0, then 6 characters (e.g. SBIN0001234).'] },
    pan: { type: String, default: '', uppercase: true, trim: true,
      match: [PAN_PATTERN, 'PAN must be 5 letters, 4 digits, then a letter (e.g. ABCDE1234F).'] },
    /*
     * ───────────────────────────────────────────────────────────────────────
     * WHETHER THE ENHANCED ESI WAGE LIMIT APPLIES. THREE-VALUED, AND NARROW.
     *
     * ESIC sets a higher gross-wage eligibility limit (₹25,000 against
     * ₹21,000) for employees covered by the provision for persons with
     * disability. Between those two figures it decides whether the employee is
     * in ESI at all — so the payroll engine cannot proceed without an answer,
     * and it refuses rather than assuming the one that removes coverage.
     *
     * WHAT THIS FIELD IS, AND DELIBERATELY IS NOT. It records one payroll
     * fact: does the enhanced limit apply. It is NOT a diagnosis, a category,
     * a percentage, a certificate number, or anything else — none of which
     * payroll needs, and all of which would put sensitive personal data in a
     * collection that is read, exported and audited far more widely than it
     * would justify. The minimum datum that makes the computation correct.
     *
     * `null` is the default and means NOT DETERMINED. It is distinct from
     * `false`: the engine refuses on `null` inside the band and proceeds on
     * `false`, and collapsing the two is precisely the defect this replaced —
     * a parameter defaulting to `false` that nothing ever set, which made the
     * enhanced limit unreachable for every employee in the system.
     *
     * Confirm with the employee before recording it either way.
     * ───────────────────────────────────────────────────────────────────────
     */
    esiEnhancedWageLimit: { type: Boolean, default: null },

    uan: { type: String, default: '', trim: true,
      match: [UAN_PATTERN, 'UAN must be exactly 12 digits.'] },
    esicNumber: { type: String, default: '', trim: true,
      match: [ESIC_PATTERN, 'ESIC number must be exactly 17 digits.'] },

    /*
     * Aadhaar: LAST FOUR DIGITS ONLY.
     *
     * Never the full number. Masking on display would still leave it in the
     * database, backups and logs; four digits serve every purpose this system
     * has. See utils/indianIdentifiers.js for the reasoning.
     */
    aadhaarLast4: { type: String, default: '', trim: true,
      match: [AADHAAR_LAST4_PATTERN, 'Store only the last 4 digits of the Aadhaar number.'] },
    allowances: { type: Number, default: 0 },
    deductions: { type: Number, default: 0 },

    skills: { type: [String], default: [] },
    emergencyContact: { type: emergencyContactSchema, default: () => ({}) },
    documents: { type: [documentSchema], default: [] },
    timeline: { type: [timelineSchema], default: [] },
    notes: { type: String, default: '' },

    maritalStatus: { type: String, default: '' },
    bloodGroup: { type: String, default: '' },
    nationality: { type: String, default: '' },
    workShift: { type: String, default: '' },

    performanceScore: { type: Number, min: 0, max: 5, default: 0 },
    okrProgress: { type: Number, min: 0, max: 100, default: 0 },
    managerFeedback: { type: String, default: '' },
    keyStrengths: { type: [String], default: [] },
    upcomingGoals: { type: [String], default: [] },
  },
  { timestamps: true }
);

employeeSchema.plugin(toJSONPlugin);

/*
 * Statuses that hold an email address: every one but 'Separated', and each of
 * them sorts before it, so `$lt: 'Separated'` selects exactly the current rows
 * using an operator every MongoDB version accepts in a partial filter (`$ne`
 * and, before 6.0, `$in` are rejected — see db/partialFilters.js). The
 * assertion keeps that true if a status is added.
 */
export const EMAIL_HOLDING_STATUSES = EMPLOYMENT_STATUSES.filter((status) => status !== SEPARATED);
if (!EMAIL_HOLDING_STATUSES.every((status) => status < SEPARATED)) {
  throw new Error('Every non-separated employment status must sort before "Separated" for the email partial index.');
}
export const CURRENT_EMAIL_FILTER = Object.freeze({ status: { $lt: SEPARATED } });

/** Current employees (headcount): everyone not Separated. */
export const CURRENT_EMPLOYEE_FILTER = Object.freeze({ status: { $ne: SEPARATED } });

employeeSchema.index(
  { email: 1 },
  { unique: true, name: 'email_unique_current', partialFilterExpression: CURRENT_EMAIL_FILTER }
);
employeeSchema.index({ department: 1, status: 1 });

employeeSchema.virtual('fullName').get(function fullName() {
  return `${this.firstName} ${this.lastName}`.trim();
});

export const Employee = mongoose.model('Employee', employeeSchema);
export default Employee;
