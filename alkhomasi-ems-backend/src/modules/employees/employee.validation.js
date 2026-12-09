import { z } from 'zod';
import { patchOf } from '../../utils/zodPatch.js';
import {
  PAN_PATTERN, UAN_PATTERN, ESIC_PATTERN, IFSC_PATTERN, PIN_CODE_PATTERN,
  toAadhaarLast4, normaliseIndianPhone, isIndianMobile,
} from '../../utils/indianIdentifiers.js';
import {
  EMPLOYMENT_TYPES, EMPLOYMENT_STATUSES, SEPARATION_REASONS, ALLOCATION_STATUSES,
} from '../../models/employee.model.js';
import { ALLOCATION_DERIVED_MESSAGE } from '../projects/allocation.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Must be a valid 24-character resource id.');
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format.');
/** A clearable date: '' and null both mean "not set". */
const nullableDate = z.preprocess((v) => (v === '' ? null : v), dateKey.nullable()).optional();

/*
 * Employment-state fields. Which are required depends on status; that
 * cross-field rule is applied by the service on the merged record
 * (employmentState.js), so a partial edit is judged against what is stored.
 */
const employmentStateFields = {
  exitDate: nullableDate,
  separationReason: z.preprocess((v) => (v === '' ? null : v), z.enum(SEPARATION_REASONS).nullable()).optional(),
  resignationDate: nullableDate,
  noticePeriodDays: z.number().int('Notice period must be a whole number of days.')
    .min(0, 'Notice period cannot be negative.').max(365, 'Notice period cannot exceed 365 days.').nullable().optional(),
  isProbation: z.boolean().optional(),
  probationEndDate: nullableDate,
  confirmationDate: nullableDate,
  /* Derived from project assignments; any value sent is refused, never silently dropped. */
  allocationStatus: z.any().refine((v) => v === undefined, { message: ALLOCATION_DERIVED_MESSAGE }).optional(),
};

/*
 * Indian mobile, shared by create, update and import.
 *
 * The pattern existed in utils but only the bulk-import schema used it, so a
 * single-employee create or edit accepted anything up to 40 characters and
 * stored it verbatim.
 */
/*
 * Normalise FIRST, then validate.
 *
 * This applied INDIAN_MOBILE_PATTERN to the raw string, which permits one
 * separator only and only after the country code — so "98765 43210" and
 * "+91 98765 43210", the two forms an Indian person is most likely to type,
 * were both rejected. Stripping punctuation before judging the digits accepts
 * every written form and still refuses anything that is not a mobile number.
 */
const indianPhone = z
  .string()
  .trim()
  .transform(normaliseIndianPhone)
  .refine(isIndianMobile, 'Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9.')
  .or(z.literal(''));

/*
 * Aadhaar input -> the last four digits, which is all this system stores.
 *
 * Built once and reused by both the optional (update) and required (new hire)
 * variants. Previously the required variant was a plain string check that
 * REPLACED this transform in the create schema, so a new hire's Aadhaar was
 * neither format-checked nor converted, and the value was then dropped because
 * only `aadhaarLast4` is persisted.
 */
function aadhaarToLast4(value, ctx) {
  const result = toAadhaarLast4(value);
  if (!result.ok) {
    ctx.addIssue({ code: 'custom', message: result.error });
    return z.NEVER;
  }
  return result.last4;
}

const emergencyContact = z.object({
  name: z.string().max(120).optional().default(''),
  relationship: z.string().max(60).optional().default(''),
  phone: z.string().max(40).optional().default(''),
  alternatePhone: z.string().max(40).optional().default(''),
  address: z.string().max(300).optional().default(''),
});

const baseEmployeeFields = {
  firstName: z.string().trim().min(1, 'First name is required.').max(60),
  lastName: z.string().trim().min(1, 'Last name is required.').max(60),
  email: z.string().trim().toLowerCase().email('Please supply a valid email address.'),
  phone: indianPhone.optional().default(''),
  employeeCode: z.string().trim().max(30).optional(),
  departmentId: objectId,
  designation: z.string().trim().min(1, 'Designation is required.').max(120),
  employmentType: z.enum(EMPLOYMENT_TYPES).optional().default('Full-Time'),
  status: z.enum(EMPLOYMENT_STATUSES).optional().default('Active'),
  joinDate: dateKey,
  ...employmentStateFields,
  dateOfBirth: dateKey.optional().or(z.literal('')),
  // Absent means not recorded; no gender is assumed.
  gender: z.enum(['Male', 'Female', 'Other']).optional(),
  location: z.string().max(200).optional().default(''),
  address: z.string().max(400).optional().default(''),
  managerId: objectId.nullable().optional(),
  /*
   * Required, not defaulted to zero.
   *
   * `.optional().default(0)` meant an employee could be created with no salary
   * and silently acquire one of 0 — which then flows into payroll as a real
   * figure. The client form requires it, but the client is a usability layer:
   * a bypassed or out-of-date caller reached this and was accepted.
   *
   * Zero is still permitted when explicitly supplied; absence is not.
   */
  baseSalary: z.coerce.number({ error: 'Base salary is required.' })
    .min(0, 'Base salary cannot be negative.')
    .max(100_000_000),
  // Payroll runs monthly only (product decision); a stored legacy value must be changed to Monthly to save.
  payFrequency: z.string().refine((v) => v === 'Monthly', {
    message: 'Payroll runs monthly only. Choose Monthly as the payroll frequency.',
  }).optional(),
  bankName: z.string().max(150).optional(),
  accountNumber: z.string().max(60).optional(),
  /*
   * Indian statutory identifiers.
   *
   * Required on CREATE (see createEmployeeSchema below), optional here so an
   * existing record without them can still be edited — a legacy employee should
   * not become unsaveable because a field was added after they joined.
   *
   * `routingNumber` and `taxFilingStatus` were removed: a US routing number and
   * filing status have no meaning in an Indian payroll, and IFSC replaces the
   * former.
   */
  ifsc: z.string().trim().toUpperCase().regex(IFSC_PATTERN,
    'IFSC must be 4 letters, a 0, then 6 characters (e.g. SBIN0001234).').optional().or(z.literal('')),
  pan: z.string().trim().toUpperCase().regex(PAN_PATTERN,
    'PAN must be 5 letters, 4 digits, then a letter (e.g. ABCDE1234F).').optional().or(z.literal('')),
  uan: z.string().trim().regex(UAN_PATTERN, 'UAN must be exactly 12 digits.').optional().or(z.literal('')),
  esicNumber: z.string().trim().regex(ESIC_PATTERN,
    'ESIC number must be exactly 17 digits.').optional().or(z.literal('')),
  /*
   * Three-valued on purpose. `null` is "not determined" and is what the
   * payroll engine refuses on inside the ESI eligibility band; `false` is a
   * recorded answer and proceeds. A two-valued boolean would collapse the two
   * and reinstate the defect this replaced.
   */
  esiEnhancedWageLimit: z.boolean().nullable().optional(),

  /*
   * Accepts a full Aadhaar as input so the employee can type what is on their
   * card, but only the last four digits are kept — the transform discards the
   * rest before it reaches the database.
   */
  aadhaar: z.string().trim().optional().transform((value, ctx) => {
    if (!value) return '';
    return aadhaarToLast4(value, ctx);
  }),

  city: z.string().trim().max(120).optional(),
  state: z.string().trim().max(120).optional(),
  pinCode: z.string().trim().regex(PIN_CODE_PATTERN, 'PIN code must be 6 digits.').optional().or(z.literal('')),
  allowances: z.coerce.number().min(0).optional(),
  deductions: z.coerce.number().min(0).optional(),
  skills: z.array(z.string().max(60)).max(50).optional(),
  emergencyContact: emergencyContact.optional(),
  notes: z.string().max(4000).optional(),
  maritalStatus: z.string().max(40).optional(),
  bloodGroup: z.string().max(10).optional(),
  nationality: z.string().max(80).optional(),
  workShift: z.string().max(80).optional(),
};

/*
 * Statutory identifiers required for a NEW hire, optional on update.
 *
 * Existing employees predate these fields; making them required everywhere
 * would leave every legacy record unsaveable, so the gap closes going forward
 * rather than blocking edits to what is already on file.
 *
 * ESIC number is deliberately NOT in this list: ESI applies only below the wage
 * limit, so a new hire above it will not have one, and demanding a number that
 * cannot exist would push someone to invent one.
 */
const REQUIRED_FOR_NEW_HIRE = {
  // `error` on z.string() covers a MISSING value too; without it zod answers
  // "Invalid input: expected string, received undefined".
  pan: z.string({ error: 'PAN is required for a new employee (5 letters, 4 digits, a letter).' }).trim().toUpperCase().regex(PAN_PATTERN,
    'PAN is required for a new employee (5 letters, 4 digits, a letter).'),
  uan: z.string().trim().regex(UAN_PATTERN,
    'UAN is required for a new employee (12 digits). Enter it once EPFO issues it.').optional().or(z.literal('')),
  ifsc: z.string({ error: 'IFSC is required so salary can be paid (e.g. SBIN0001234).' }).trim().toUpperCase().regex(IFSC_PATTERN,
    'IFSC is required so salary can be paid (e.g. SBIN0001234).'),
  /*
   * Required, and still transformed to the last four digits.
   *
   * This key overrides the base field in `createEmployeeSchema`, so it has to
   * carry the transform itself — otherwise the raw input survives validation
   * under the name `aadhaar` and never reaches the persisted `aadhaarLast4`.
   */
  aadhaar: z.string({ error: 'Aadhaar is required for a new employee. Only the last 4 digits are stored.' }).trim()
    .min(4, 'Aadhaar is required for a new employee. Only the last 4 digits are stored.')
    .transform(aadhaarToLast4),
};

export const createEmployeeSchema = {
  body: z.object({ ...baseEmployeeFields, ...REQUIRED_FOR_NEW_HIRE }).refine(
    (data) => !data.exitDate || data.exitDate >= data.joinDate,
    { message: 'The exit date cannot fall before the join date.', path: ['exitDate'] }
  ),
};

export const updateEmployeeSchema = {
  params: z.object({ id: objectId }),
  body: patchOf(baseEmployeeFields).refine(
    (data) => Object.keys(data).length > 0,
    { message: 'Supply at least one field to update.' }
  ),
};

export const idParamSchema = { params: z.object({ id: objectId }) };

/** One document on one employee. */
export const documentParamSchema = {
  params: z.object({ id: objectId, docId: z.string().trim().min(1).max(100) }),
};

/*
 * The batch photograph-URL request.
 *
 * `objectId` rather than `z.string()` for a reason that is not tidiness: these
 * ids go into `{ _id: { $in: ids } }`, and a value that is not a valid id makes
 * Mongoose throw a CastError — a 500 from a malformed request. The cap is
 * repeated from `AVATAR_URL_BATCH_LIMIT` here because zod needs a literal; the
 * guard suite asserts the two agree.
 */
export const avatarUrlsSchema = {
  body: z.object({
    ids: z.array(objectId).min(1, 'Supply at least one employee id.').max(100),
  }),
};

export const listEmployeesSchema = {
  query: z.object({
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(20),
    search: z.string().trim().max(200).optional(),
    departmentId: z.union([objectId, z.literal('All')]).optional(),
    status: z.union([z.enum(EMPLOYMENT_STATUSES), z.literal('All')]).optional(),
    employmentType: z.union([z.enum(EMPLOYMENT_TYPES), z.literal('All')]).optional(),
    allocationStatus: z.union([z.enum(ALLOCATION_STATUSES), z.literal('NotSet'), z.literal('All')]).optional(),
    isProbation: z.enum(['true', 'false']).optional(),
    designation: z.string().max(120).optional(),
    managerId: objectId.optional(),
    // 'fullName' is the default the employee list sends; it is expanded to a
    // firstName+lastName sort by the service. 'department' sorts by the stored
    // department name.
    sortBy: z.enum([
      'fullName', 'firstName', 'lastName', 'email', 'joinDate', 'designation',
      'department', 'status', 'baseSalary', 'employeeCode', 'createdAt',
    ]).optional(),
    sortOrder: z.enum(['asc', 'desc']).optional(),
  }),
};

export const employeeOptionsSchema = {
  query: z.object({
    search: z.string().trim().max(200).optional(),
    department: objectId.optional(),
    status: z.union([z.enum(EMPLOYMENT_STATUSES), z.literal('All')]).optional(),
    limit: z.coerce.number().int().min(1).max(5000).optional().default(1000),
  }).transform(({ department, ...rest }) => ({ ...rest, departmentId: department })),
};

export const bulkImportSchema = {
  body: z.object({
    employees: z
      .array(
        z.object({
          firstName: z.string().trim().min(1).max(60),
          lastName: z.string().trim().min(1).max(60),
          email: z.string().trim().toLowerCase().email(),
          // Indian mobile, via the shared field so import and create cannot drift.
          phone: indianPhone.optional(),
          departmentId: objectId.optional(),
          departmentName: z.string().max(100).optional(),
          // Required on import. These were optional and back-filled with
          // defaults, which turned an incomplete spreadsheet row into a
          // plausible-looking employee. A row missing them is now rejected and
          // reported to the importer.
          designation: z.string().trim().min(1, 'Designation is required for every imported row.').max(120),
          employmentType: z.enum(EMPLOYMENT_TYPES, {
            error: `Employment type must be one of: ${EMPLOYMENT_TYPES.join(', ')}.`,
          }),
          status: z.enum(EMPLOYMENT_STATUSES).optional().default('Active'),
          joinDate: dateKey,
          ...employmentStateFields,
          // Required, as on a single create: a row without a salary is refused, never stored as 0.
          baseSalary: z.preprocess(
            (v) => (v === '' || v === null ? undefined : v),
            z.coerce.number({ error: 'Base salary is required for every imported row (a number).' })
              .min(0, 'Base salary cannot be negative.').max(100_000_000)
          ),
          location: z.string().max(200).optional(),
        })
      )
      .min(1, 'Supply at least one employee row to import.')
      .max(1000, 'A single import batch is limited to 1000 rows.'),
  }),
};

export const bulkStatusSchema = {
  body: z.object({
    ids: z.array(objectId).min(1, 'Select at least one employee.').max(500),
    status: z.enum(EMPLOYMENT_STATUSES),
    // One set for every selected employee; required by status (see employmentState.js).
    separationReason: employmentStateFields.separationReason,
    exitDate: employmentStateFields.exitDate,
    resignationDate: employmentStateFields.resignationDate,
  }),
};

export const bulkDepartmentSchema = {
  body: z.object({
    ids: z.array(objectId).min(1, 'Select at least one employee.').max(500),
    departmentId: objectId,
  }),
};

export const deleteEmployeeSchema = {
  params: z.object({ id: objectId }),
  query: z.object({
    mode: z.enum(['soft', 'hard']).optional().default('soft'),
    // A soft removal separates the employee and needs the same details as a status edit.
    separationReason: employmentStateFields.separationReason,
    exitDate: employmentStateFields.exitDate,
    resignationDate: employmentStateFields.resignationDate,
  }),
};

export default {
  createEmployeeSchema, updateEmployeeSchema, idParamSchema, documentParamSchema, avatarUrlsSchema, listEmployeesSchema, employeeOptionsSchema,
  bulkImportSchema, bulkStatusSchema, bulkDepartmentSchema, deleteEmployeeSchema,
};
