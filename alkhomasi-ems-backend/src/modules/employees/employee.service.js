import mongoose from 'mongoose';
import { Employee, SEPARATED, NOTICE_PERIOD } from '../../models/employee.model.js';
import { Counter } from '../../models/counter.model.js';
import { Department } from '../../models/department.model.js';
import { User } from '../../models/user.model.js';
import { Session } from '../../models/session.model.js';
import { SENSITIVE_EMPLOYEE_FIELDS } from '../../config/sensitiveFields.js';
import { PERMISSIONS } from '../../config/permissions.js';
import { userHasPermission } from '../../middleware/rbac.middleware.js';
import { ApiError } from '../../utils/ApiError.js';
import { todayKey } from '../../utils/dates.js';
import { presentDocuments } from './employeeDocument.presenter.js';
import { recomputeAllocation, ensureAllocationFresh } from '../projects/allocation.js';
import { PayrollRecord, SalaryStructure, SalaryHistory, BonusDeduction } from '../../models/payroll.model.js';
import { AttendanceRecord } from '../../models/attendance.model.js';
import { LeaveRequest } from '../../models/leave.model.js';
import { Timesheet } from '../../models/timesheet.model.js';
import { ProjectAssignment } from '../../models/projectAssignment.model.js';
import { FnfSettlement } from '../../models/fnf.model.js';
import { CertificateLog } from '../../models/certificate.model.js';
import { PerformanceReview, PerformanceGoal } from '../../models/performance.model.js';
import {
  assertValidStatusTransition, assertEmploymentState, employmentStateOf, employmentStateProblems,
  EMPLOYMENT_STATE_FIELDS,
} from './employmentState.js';
import {
  getPaginationParams, buildPaginationMeta, buildSort, buildSearchFilter, escapeRegex,
} from '../../utils/pagination.js';

export { assertValidStatusTransition };

/**
 * Fields withheld from callers lacking employees.view_salary.
 *
 * Defined in config/sensitiveFields.js, not here. The same list now governs
 * response stripping, the write guard below, and audit redaction — three
 * consumers, one definition, so a field added to one cannot be missed by the
 * others.
 */
const SENSITIVE_FIELDS = SENSITIVE_EMPLOYEE_FIELDS;

function stripSensitive(record) {
  const clone = { ...record };
  for (const field of SENSITIVE_FIELDS) delete clone[field];
  return clone;
}

/*
 * Moves the validated Aadhaar value onto the field the model actually persists.
 *
 * Validation accepts a full Aadhaar (or the last four) under the key `aadhaar`
 * and reduces it to four digits; the document stores `aadhaarLast4`. Nothing
 * bridged the two names, so mongoose — strict by default — dropped the value
 * and a field that is REQUIRED at hire was silently never saved.
 */
function mapAadhaarToStoredField(payload) {
  if (!payload || !Object.hasOwn(payload, 'aadhaar')) return payload;
  const { aadhaar, ...rest } = payload;
  return { ...rest, aadhaarLast4: aadhaar ?? '' };
}

/** True when an inbound value would actually change what is stored. */
function isActualChange(incoming, current) {
  if (incoming === undefined) return false;
  if (typeof current === 'number' || typeof incoming === 'number') {
    return Number(incoming ?? 0) !== Number(current ?? 0);
  }
  return String(incoming ?? '') !== String(current ?? '');
}

/*
 * Rejects an attempt to CHANGE compensation or statutory identity fields, and
 * drops unchanged echoes of them.
 *
 * Driven by the same SENSITIVE_FIELDS list as `stripSensitive` above, and
 * deliberately next to it: `employees.edit` covers the whole document, so
 * without this a role that cannot READ a salary could still rewrite it — and
 * redirect the bank account it is paid into. Read-strip and write-guard must
 * reference one list or they drift.
 *
 * A stale doc comment above `stripSensitive` claimed the opposite of this
 * function — "fields are dropped silently rather than rejected" — and outlived
 * the behaviour it described by one phase. `tests/verify-authz.mjs` was written to
 * agree with the comment rather than the code and carried two failures for it.
 * Exported so `tests/verify-sensitive-write.mjs` can execute the rule rather than
 * read it.
 *
 * Previously these were stripped silently, so the request returned 200
 * "Employee updated successfully." while discarding part of the payload — an HR
 * Executive correcting a salary was told it had worked when it had not. Where a
 * fix can either make the value present or make the failure loud, the loud one
 * is correct.
 *
 * Only a real change is refused. The edit drawer submits the whole form, so an
 * authorised-but-unrelated edit (a phone number, say) legitimately echoes back
 * the values it was given; refusing those would break ordinary editing without
 * protecting anything.
 */
export function assertNoSensitiveChanges(payload, existing) {
  const attempted = SENSITIVE_FIELDS.filter(
    (field) => Object.hasOwn(payload ?? {}, field) && isActualChange(payload[field], existing?.[field])
  );
  if (attempted.length > 0) {
    throw ApiError.forbidden(
      `Your role cannot change these fields: ${attempted.join(', ')}. ` +
        'They require the "View Compensation Data" permission.'
    );
  }
  const clone = { ...payload };
  for (const field of SENSITIVE_FIELDS) delete clone[field];
  return clone;
}

/**
 * Flattens a populated document into the denormalised shape the UI renders
 * (fullName, departmentName, managerName) without the client needing joins.
 */
export function present(doc, { includeSensitive = true } = {}) {
  if (!doc) return null;
  const record = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  const id = String(record._id ?? record.id);

  const department = record.department;
  const manager = record.manager;

  const shaped = {
    ...record,
    id,
    fullName: `${record.firstName ?? ''} ${record.lastName ?? ''}`.trim(),
    // Guaranteed defaults for fields the UI renders unconditionally. Queries
    // that project a narrow field set (the salary-gated paths do) would
    // otherwise return documents missing these, and the UI would render blanks
    // rather than raise anything.
    phone: record.phone ?? '',
    /*
     * A FLAG, not a URL. Minting a presigned URL per row would mean one
     * two-minute credential for every employee in the list, in a response body
     * that gets cached and logged, most of them for rows nobody looks at. The
     * client asks for a URL when it actually renders a photograph.
     */
    hasPhoto: Boolean(record.avatarKey),
    gender: record.gender ?? '',
    location: record.location ?? '',
    dateOfBirth: record.dateOfBirth ?? '',
    address: record.address ?? '',
    skills: record.skills ?? [],
    // Presented: file metadata only, never the storage key.
    documents: presentDocuments(record.documents),
    emergencyContact: record.emergencyContact ?? { name: '', relationship: '', phone: '' },
    timeline: record.timeline ?? [],
    departmentId: department ? String(department._id ?? department) : null,
    departmentName: department?.name ?? record.departmentName ?? '',
    managerId: manager ? String(manager._id ?? manager) : null,
    managerName: manager?.firstName ? `${manager.firstName} ${manager.lastName}` : record.managerName ?? '',
    role: record.designation,
    // Absent on records written before these fields existed: shown as missing, never guessed.
    separationReason: record.separationReason ?? null,
    resignationDate: record.resignationDate ?? null,
    exitDate: record.exitDate ?? null,
    noticePeriodDays: record.noticePeriodDays ?? null,
    isProbation: record.isProbation === true,
    probationEndDate: record.probationEndDate ?? null,
    confirmationDate: record.confirmationDate ?? null,
    allocationStatus: record.allocationStatus ?? null,
  };

  delete shaped._id;
  delete shaped.__v;
  delete shaped.department;
  delete shaped.manager;
  delete shaped.statusMigrationBackup;
  delete shaped.allocationRevision;
  delete shaped.allocationMigrationBackup;

  return includeSensitive ? shaped : stripSensitive(shaped);
}

/*
 * The basic directory: the ONLY fields a colleague without full access sees.
 * An allow-list on purpose — a field added to the model is not published here
 * until someone decides it is directory information.
 */
export const DIRECTORY_FIELDS = Object.freeze([
  'id', 'employeeCode', 'firstName', 'lastName', 'fullName', 'hasPhoto', 'designation', 'role',
  'departmentId', 'departmentName', 'email', 'phone', 'managerId', 'managerName', 'status',
]);

/** Sort keys that reveal nothing beyond the directory fields. */
export const DIRECTORY_SORT_KEYS = Object.freeze([
  'fullName', 'firstName', 'lastName', 'email', 'designation', 'department', 'status', 'employeeCode',
]);

export function presentDirectory(doc) {
  const full = present(doc, { includeSensitive: false });
  if (!full) return null;
  const out = {};
  for (const field of DIRECTORY_FIELDS) out[field] = full[field];
  out.accessLevel = 'directory';
  return out;
}

/**
 * Who the caller may see in full. Org-wide with `employees.view_full`;
 * otherwise themselves, everyone below them in the reporting chain, and the
 * members of any department they head.
 */
export async function resolveEmployeeAccess(user) {
  const selfId = user?.employeeId ? String(user.employeeId) : null;
  const access = { all: false, selfId, subordinateIds: new Set(), headedDepartmentIds: new Set() };
  if (await userHasPermission(user, PERMISSIONS.EMPLOYEES_VIEW_FULL)) {
    access.all = true;
    return access;
  }
  if (!selfId) return access;

  const headed = await Department.find({ head: selfId }).select('_id').lean();
  headed.forEach((d) => access.headedDepartmentIds.add(String(d._id)));

  // Breadth-first down the manager chain; bounded so a cycle cannot loop.
  let frontier = [selfId];
  for (let depth = 0; depth < 15 && frontier.length; depth += 1) {
    const reports = await Employee.find({ manager: { $in: frontier } }).select('_id').lean();
    frontier = reports.map((r) => String(r._id)).filter((id) => id !== selfId && !access.subordinateIds.has(id));
    frontier.forEach((id) => access.subordinateIds.add(id));
  }
  return access;
}

/** Whether the resolved access covers one (raw or presented) employee record. */
export function hasFullAccess(access, doc) {
  if (!access || access.all) return true;
  const id = String(doc?._id ?? doc?.id ?? '');
  if (access.selfId && id === access.selfId) return true;
  if (access.subordinateIds.has(id)) return true;
  const department = doc?.department?._id ?? doc?.department ?? doc?.departmentId;
  return Boolean(department) && access.headedDepartmentIds.has(String(department));
}

/** Presents a record at the level the caller is entitled to. */
export function presentFor(doc, access, { includeSensitive = false } = {}) {
  if (!hasFullAccess(access, doc)) return presentDirectory(doc);
  const shaped = present(doc, { includeSensitive });
  // Personnel documents go to the owner and `employees.view_full` only, not the manager chain.
  if (!access?.all && String(access?.selfId ?? '') !== shaped.id) delete shaped.documents;
  return shaped;
}

async function assertDepartmentExists(departmentId, session = null) {
  const department = await Department.findById(departmentId, null, session ? { session } : {});
  if (!department) throw ApiError.badRequest(`No department exists with id "${departmentId}".`);
  return department;
}

/** Email uniqueness applies to current employees; a separated person may be rehired. */
async function assertEmailAvailable(email, excludeId = null) {
  const query = { email: email.toLowerCase(), status: { $ne: SEPARATED } };
  if (excludeId) query._id = { $ne: excludeId };
  const existing = await Employee.findOne(query);
  if (existing) {
    throw ApiError.conflict(`The email address "${email}" is already assigned to employee ${existing.employeeCode}.`);
  }
}

/**
 * Reserves `count` consecutive employee codes with ONE atomic `$inc`.
 *
 * The counter is numeric, so the old lexicographic "EMP-9999 > EMP-10000"
 * failure cannot recur, and the unique index on `employeeCode` stays the
 * backstop. When the counter does not exist yet (a fresh database, where the
 * first code is EMP-1001) it is seeded from the numeric maximum of existing codes.
 */
export async function reserveEmployeeCodes(count = 1, { session = null, prefix = 'EMP' } = {}) {
  if (!Number.isInteger(count) || count < 1) throw new Error('reserveEmployeeCodes needs a positive count.');
  const options = { new: true, upsert: true, setDefaultsOnInsert: true, ...(session ? { session } : {}) };
  let counter = await Counter.findOneAndUpdate({ prefix }, { $inc: { seq: count } }, options);

  if (counter.seq === count) {
    const existing = await Employee.find(
      { employeeCode: new RegExp(`^${escapeRegex(prefix)}-\\d+$`) }, null, session ? { session } : {}
    ).select('employeeCode').lean();
    const highest = existing.reduce((max, e) => {
      const n = Number.parseInt(String(e.employeeCode).split('-')[1], 10);
      return Number.isFinite(n) && n > max ? n : max;
    }, 1000);
    counter = await Counter.findOneAndUpdate(
      { prefix }, { $max: { seq: highest + count } }, { new: true, ...(session ? { session } : {}) }
    );
  }

  const first = counter.seq - count + 1;
  return Array.from({ length: count }, (_, i) => `${prefix}-${first + i}`);
}

/** The next single employee code (shared by create, import and trainee conversion). */
export async function nextEmployeeCode({ session = null } = {}) {
  const [code] = await reserveEmployeeCodes(1, { session });
  return code;
}

/**
 * Everything that must happen when employees are Separated: their user
 * accounts stop working (inactive, token version bumped so issued access tokens
 * die, refresh sessions revoked) and nobody keeps reporting to, or being headed
 * by, them. Notice Period does not trigger this — they are still working.
 */
export async function applySeparationSideEffects(ids, session = null) {
  const list = [...new Set((ids ?? []).map(String))];
  if (!list.length) return { usersDeactivated: 0 };
  const opts = session ? { session } : {};

  await Employee.updateMany({ manager: { $in: list } }, { $set: { manager: null } }, opts);
  await Department.updateMany({ head: { $in: list } }, { $set: { head: null } }, opts);

  const users = await User.find({ employeeId: { $in: list } }, null, opts).select('_id').lean();
  const userIds = users.map((u) => u._id);
  if (userIds.length) {
    await User.updateMany({ _id: { $in: userIds } }, { $set: { isActive: false }, $inc: { tokenVersion: 1 } }, opts);
    await Session.updateMany({ user: { $in: userIds }, revokedAt: null }, { $set: { revokedAt: new Date() } }, opts);
  }
  return { usersDeactivated: userIds.length };
}

/** Filter shared by the paged list and the picker options. */
function buildListFilter(query, restrictToDepartment) {
  const filter = {};
  if (query.departmentId && query.departmentId !== 'All') filter.department = query.departmentId;
  if (query.status && query.status !== 'All') filter.status = query.status;
  if (query.employmentType && query.employmentType !== 'All') filter.employmentType = query.employmentType;
  if (query.allocationStatus === 'NotSet') filter.allocationStatus = null;
  else if (query.allocationStatus && query.allocationStatus !== 'All') filter.allocationStatus = query.allocationStatus;
  if (query.isProbation === 'true') filter.isProbation = true;
  else if (query.isProbation === 'false') filter.isProbation = { $ne: true };
  if (query.designation) filter.designation = query.designation;
  if (query.managerId) filter.manager = query.managerId;

  // Department-scoped roles never see outside their own department, whatever
  // they pass as a filter.
  if (restrictToDepartment) filter.department = restrictToDepartment;

  const search = buildSearchFilter(query.search, ['firstName', 'lastName', 'email', 'designation', 'employeeCode']);
  return search ? { $and: [filter, search] } : filter;
}

const FULL_SORT_KEYS = [...DIRECTORY_SORT_KEYS, 'joinDate', 'baseSalary', 'createdAt'];

/*
 * One page ordered by department NAME (the stored field is an id, so a plain
 * sort grouped departments in creation order). Walks the departments in name
 * order and takes the page's slice from each; then by person name.
 */
async function findByDepartmentName(filter, direction, skip, limit) {
  const departments = await Department.find().select('_id name').sort({ name: direction }).lean();
  const buckets = [...departments.map((d) => d._id), null];
  if (direction < 0) buckets.unshift(buckets.pop());
  const out = [];
  let toSkip = skip;
  for (const department of buckets) {
    if (out.length >= limit) break;
    const scoped = { $and: [filter, { department }] };
    const count = await Employee.countDocuments(scoped);
    if (toSkip >= count) {
      toSkip -= count;
      continue;
    }
    const docs = await Employee.find(scoped)
      .populate('department', 'name code')
      .populate('manager', 'firstName lastName employeeCode')
      .sort({ firstName: 1, lastName: 1 })
      .skip(toSkip)
      .limit(limit - out.length)
      .lean();
    out.push(...docs);
    toSkip = 0;
  }
  return out;
}

/**
 * `access` (from resolveEmployeeAccess) decides per row whether the caller sees
 * the full record or the directory entry. Omitted, every row is full — the
 * internal callers' behaviour.
 */
export async function list(query, { includeSensitive = true, restrictToDepartment = null, access = null } = {}) {
  await ensureAllocationFresh();
  const { page, limit, skip } = getPaginationParams(query);
  const finalFilter = buildListFilter(query, restrictToDepartment);

  // A directory-level caller may only order by directory fields: sorting by a
  // hidden field (join date, salary) would leak it through the ordering.
  const allowedSorts = !access || access.all ? FULL_SORT_KEYS : DIRECTORY_SORT_KEYS;
  const sort = buildSort(query, allowedSorts, { firstName: 1, lastName: 1 });

  const [docs, totalItems] = await Promise.all([
    query.sortBy === 'department' && allowedSorts.includes('department')
      ? findByDepartmentName(finalFilter, query.sortOrder === 'desc' ? -1 : 1, skip, limit)
      : Employee.find(finalFilter)
        .populate('department', 'name code')
        .populate('manager', 'firstName lastName employeeCode')
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .lean(),
    Employee.countDocuments(finalFilter),
  ]);

  return {
    data: docs.map((doc) => (access ? presentFor(doc, access, { includeSensitive }) : present(doc, { includeSensitive }))),
    meta: buildPaginationMeta({ page, limit, totalItems }),
  };
}

export const OPTIONS_DEFAULT_LIMIT = 1000;
export const OPTIONS_MAX_LIMIT = 5000;

/** Lightweight picker rows: `{ id, name, employeeCode, department: {id,name}, designation, hasPhoto }`. */
export async function listOptions(query = {}, { restrictToDepartment = null } = {}) {
  const requested = Number.parseInt(query.limit, 10) || OPTIONS_DEFAULT_LIMIT;
  const limit = Math.min(OPTIONS_MAX_LIMIT, Math.max(1, requested));
  const docs = await Employee.find(buildListFilter(query, restrictToDepartment))
    .select('firstName lastName employeeCode designation department avatarKey')
    .populate('department', 'name')
    .sort({ firstName: 1, lastName: 1 })
    .limit(limit)
    .lean();
  return docs.map((doc) => ({
    id: String(doc._id),
    name: `${doc.firstName ?? ''} ${doc.lastName ?? ''}`.trim(),
    employeeCode: doc.employeeCode,
    department: doc.department
      ? { id: String(doc.department._id ?? doc.department), name: doc.department.name ?? '' }
      : null,
    designation: doc.designation ?? '',
    // A flag, as in the list; the storage key itself never leaves the server.
    hasPhoto: Boolean(doc.avatarKey),
  }));
}

export async function getById(id, { includeSensitive = true, access = null } = {}) {
  await ensureAllocationFresh();
  const doc = await Employee.findById(id)
    .populate('department', 'name code')
    .populate('manager', 'firstName lastName employeeCode')
    .lean();
  if (!doc) throw ApiError.notFound(`No employee exists with id "${id}".`);
  return access ? presentFor(doc, access, { includeSensitive }) : present(doc, { includeSensitive });
}

export async function create(payload, actorName = 'System') {
  await assertEmailAvailable(payload.email);
  const department = await assertDepartmentExists(payload.departmentId);

  if (payload.managerId) {
    const manager = await Employee.findById(payload.managerId);
    if (!manager) throw ApiError.badRequest('The selected reporting manager does not exist.');
  }

  if (payload.status === SEPARATED) {
    throw ApiError.unprocessable('A new employee record cannot start as Separated.');
  }
  assertEmploymentState(employmentStateOf({ ...payload, status: payload.status ?? 'Active' }));

  const employeeCode = payload.employeeCode || (await nextEmployeeCode());
  const codeTaken = await Employee.findOne({ employeeCode: employeeCode.toUpperCase() });
  if (codeTaken) throw ApiError.conflict(`Employee code "${employeeCode}" is already in use.`);

  const { departmentId, managerId, ...rest } = mapAadhaarToStoredField(payload);

  const created = await Employee.create({
    ...rest,
    employeeCode,
    department: departmentId,
    manager: managerId || null,
    timeline: [
      {
        id: `tl-${Date.now()}`,
        title: 'Employee Onboarded',
        date: payload.joinDate,
        category: 'onboarding',
        description: `Joined ${department.name} as ${payload.designation}.`,
        author: actorName,
      },
    ],
  });

  await recalculateHeadcount(department._id);
  // Derived, never taken from the request: a new hire has no assignments yet.
  await recomputeAllocation({ employeeIds: [created._id] });
  return getById(created._id);
}

export async function update(id, rawPayload, actorName = 'System', { canEditSalary = false } = {}) {
  const existing = await Employee.findById(id);
  if (!existing) throw ApiError.notFound(`No employee exists with id "${id}".`);

  /*
   * Aadhaar is renamed to its stored field FIRST, then compensation is vetted,
   * so nothing downstream can act on a value the caller was not entitled to
   * send.
   *
   * Order matters: SENSITIVE_FIELDS guards `aadhaarLast4`, but validation emits
   * the value under `aadhaar`. Vetting before the rename would let an identity
   * field slip past the write guard.
   */
  const normalised = mapAadhaarToStoredField(rawPayload);
  const payload = canEditSalary ? normalised : assertNoSensitiveChanges(normalised, existing);

  if (payload.email && payload.email !== existing.email) {
    await assertEmailAvailable(payload.email, id);
  }

  if (payload.status && payload.status !== existing.status) {
    assertValidStatusTransition(existing.status, payload.status);
  }
  const separating = payload.status === SEPARATED && existing.status !== SEPARATED;
  const withdrawingNotice = payload.status === 'Active' && existing.status === NOTICE_PERIOD;
  // Only a real change re-checks the state, so an unrelated edit of a legacy record is not blocked.
  const touchesState = EMPLOYMENT_STATE_FIELDS.some(
    (field) => Object.hasOwn(payload, field) && String(payload[field] ?? '') !== String(existing[field] ?? '')
  );
  if (withdrawingNotice) {
    // Resignation withdrawn: the notice dates no longer describe anything.
    payload.resignationDate = null;
    payload.exitDate = null;
  }
  if (separating && existing.isProbation === true && !Object.hasOwn(payload, 'isProbation')) {
    // Probation ends with employment; its end date stays on record.
    payload.isProbation = false;
  }
  if (touchesState) {
    const current = employmentStateOf(existing);
    const incoming = Object.fromEntries(EMPLOYMENT_STATE_FIELDS.filter((f) => Object.hasOwn(payload, f)).map((f) => [f, payload[f]]));
    assertEmploymentState(employmentStateOf({ ...current, ...incoming }));
  }

  const timeline = [...(existing.timeline || [])];
  const previousDepartment = existing.department;

  if (payload.departmentId && String(payload.departmentId) !== String(existing.department)) {
    const target = await assertDepartmentExists(payload.departmentId);
    const previous = await Department.findById(existing.department).lean();
    timeline.unshift({
      id: `tl-${Date.now()}`,
      title: 'Department Transferred',
      date: todayKey(),
      category: 'general',
      description: `Transferred from ${previous?.name ?? 'Unassigned'} to ${target.name}.`,
      author: actorName,
    });
  }

  if (payload.designation && payload.designation !== existing.designation) {
    timeline.unshift({
      id: `tl-${Date.now() + 1}`,
      title: 'Designation Updated',
      date: todayKey(),
      category: 'promotion',
      description: `Title changed from ${existing.designation} to ${payload.designation}.`,
      author: actorName,
    });
  }

  if (payload.managerId) {
    const manager = await Employee.findById(payload.managerId);
    if (!manager) throw ApiError.badRequest('The selected reporting manager does not exist.');
    if (String(payload.managerId) === String(id)) {
      throw ApiError.badRequest('An employee cannot be set as their own reporting manager.');
    }
  }

  const { departmentId, managerId, ...rest } = payload;
  const updates = { ...rest, timeline };
  if (departmentId !== undefined) updates.department = departmentId;
  if (managerId !== undefined) updates.manager = managerId || null;

  if (payload.status && payload.status !== existing.status) {
    timeline.unshift({
      id: `tl-${Date.now() + 2}`,
      title: separating ? 'Employee Separated' : `Status changed to ${payload.status}`,
      date: todayKey(),
      category: 'general',
      description: separating
        ? `Separated (${payload.separationReason ?? existing.separationReason}); last working day ${updates.exitDate ?? existing.exitDate}.`
        : `Status changed from ${existing.status} to ${payload.status}.`,
      author: actorName,
    });
  }

  Object.assign(existing, updates);
  await existing.save();

  if (separating) await applySeparationSideEffects([id]);
  if (payload.status !== undefined || payload.exitDate !== undefined) await recomputeAllocation({ employeeIds: [id] });

  if (separating && !(departmentId && String(departmentId) !== String(previousDepartment))) {
    await recalculateHeadcount(previousDepartment);
  }

  if (departmentId && String(departmentId) !== String(previousDepartment)) {
    await Promise.all([recalculateHeadcount(previousDepartment), recalculateHeadcount(departmentId)]);
  }

  return getById(id);
}

/**
 * Removal has two modes.
 *  - soft (default): marks the record Separated, preserving payroll,
 *    attendance, and audit history. Needs the separation details — reason,
 *    last working day, and the resignation date when the reason is Resigned —
 *    exactly as a status edit does; none of them is assumed.
 *  - hard: physically removes the row. Only permitted when no financial history
 *    exists, and it re-parents any dependents first so nothing is orphaned.
 */
export async function remove(id, { mode = 'soft', actorName = 'System', separation = {} } = {}) {
  const employee = await Employee.findById(id);
  if (!employee) throw ApiError.notFound(`No employee exists with id "${id}".`);

  const departmentId = employee.department;

  if (mode === 'soft') {
    if (employee.status === SEPARATED) {
      throw ApiError.conflict('This employee record is already separated.');
    }
    const details = separationDetails(separation, employee);
    assertEmploymentState(employmentStateOf({ ...employmentStateOf(employee), ...details }), employee.employeeCode);
    Object.assign(employee, details);
    employee.timeline.unshift({
      id: `tl-${Date.now()}`,
      title: 'Employee Separated',
      date: todayKey(),
      category: 'general',
      description: `Separated (${details.separationReason}); last working day ${details.exitDate}. Login deactivated.`,
      author: actorName,
    });
    await employee.save();
  } else {
    await assertNoEmploymentHistory(employee);
    await Employee.deleteOne({ _id: id });
  }

  // Re-parent dependents and shut the linked account, then unlink it as before.
  await applySeparationSideEffects([id]);
  if (mode === 'soft') await recomputeAllocation({ employeeIds: [id] });
  await User.updateMany({ employeeId: id }, { $set: { employeeId: null } });

  await recalculateHeadcount(departmentId);
  return { id: String(id), mode };
}

/*
 * Records that must keep pointing at the employee: a hard delete with any of
 * them would orphan payslips, attendance, leave, timesheets or a settlement.
 */
const HISTORY_MODELS = [
  ['payslip', PayrollRecord], ['salary structure', SalaryStructure], ['salary history entry', SalaryHistory],
  ['bonus or deduction', BonusDeduction], ['attendance record', AttendanceRecord], ['leave request', LeaveRequest],
  ['timesheet', Timesheet], ['project assignment', ProjectAssignment], ['Full & Final settlement', FnfSettlement],
  ['certificate', CertificateLog], ['performance review', PerformanceReview], ['goal', PerformanceGoal],
];

/** Refuses a permanent delete while any history exists; soft separation keeps it instead. */
async function assertNoEmploymentHistory(employee) {
  const counts = await Promise.all(HISTORY_MODELS.map(([, Model]) => Model.countDocuments({ employee: employee._id })));
  const held = HISTORY_MODELS.map(([label], i) => (counts[i] ? `${counts[i]} ${label}(s)` : null)).filter(Boolean);
  if (held.length) {
    throw ApiError.conflict(
      `${employee.employeeCode} cannot be permanently deleted because records refer to them: ${held.join(', ')}. ` +
        'Separate the employee instead; their history is kept.'
    );
  }
}

/**
 * The fields a move to Separated writes. Supplied values win; otherwise the
 * employee's own recorded notice dates are used (a Notice Period employee
 * already has them). Nothing is invented — a gap fails the state check.
 */
function separationDetails(supplied = {}, employee = {}) {
  const pick = (field) => (supplied[field] === undefined || supplied[field] === '' ? (employee[field] ?? null) : supplied[field]);
  return {
    status: SEPARATED,
    separationReason: pick('separationReason'),
    exitDate: pick('exitDate'),
    resignationDate: pick('resignationDate'),
    isProbation: false,
  };
}

/** Recomputes a department's active headcount from the employee collection. */
export async function recalculateHeadcount(departmentId) {
  if (!departmentId) return;
  const count = await Employee.countDocuments({ department: departmentId, status: { $ne: SEPARATED } });
  await Department.updateOne({ _id: departmentId }, { $set: { employeeCount: count } });
}

export async function recalculateAllHeadcounts() {
  const departments = await Department.find().select('_id').lean();
  await Promise.all(departments.map((d) => recalculateHeadcount(d._id)));
}

/**
 * Validates an entire import batch BEFORE writing anything, then inserts inside
 * a transaction. Either every row lands or none does — a partially-applied
 * import is far worse than a rejected one.
 */
export async function bulkImport(rows, actorName = 'System') {
  const departments = await Department.find().lean();
  const departmentsByName = new Map(departments.map((d) => [d.name.toLowerCase(), d]));
  const departmentsById = new Map(departments.map((d) => [String(d._id), d]));

  // Only the emails in this file, and only current holders of them.
  const importEmails = [...new Set(rows.map((row) => row.email.toLowerCase()))];
  const existingEmails = new Set(
    (await Employee.find({ email: { $in: importEmails }, status: { $ne: SEPARATED } }).select('email').lean())
      .map((e) => e.email.toLowerCase())
  );

  const errors = [];
  const accepted = [];
  const seenInBatch = new Set();

  rows.forEach((row, index) => {
    const rowNumber = index + 1;
    const email = row.email.toLowerCase();

    if (existingEmails.has(email)) {
      errors.push({ row: rowNumber, field: 'email', message: `"${row.email}" already belongs to an existing employee.` });
      return;
    }
    if (seenInBatch.has(email)) {
      errors.push({ row: rowNumber, field: 'email', message: `"${row.email}" appears more than once in this file.` });
      return;
    }
    seenInBatch.add(email);

    let department = null;
    if (row.departmentId) department = departmentsById.get(String(row.departmentId));
    else if (row.departmentName) department = departmentsByName.get(row.departmentName.toLowerCase());

    if (!department) {
      errors.push({
        row: rowNumber,
        field: 'department',
        message: `Department "${row.departmentName ?? row.departmentId ?? '(blank)'}" was not found.`,
      });
      return;
    }
    const stateProblems = row.status === SEPARATED
      ? [{ field: 'status', message: 'An imported employee cannot start as Separated.' }]
      : employmentStateProblems(employmentStateOf(row));
    if (stateProblems.length) {
      stateProblems.forEach((p) => errors.push({ row: rowNumber, field: p.field, message: p.message }));
      return;
    }
    accepted.push({ row, index, email, department });
  });

  if (errors.length) {
    throw ApiError.unprocessable(
      `The import was rejected because ${errors.length} row(s) failed validation. No records were created.`,
      errors
    );
  }

  // Codes are reserved only once every row is valid, in a single $inc, from the
  // same counter single creates use — a rejected file burns no numbers.
  const codes = await reserveEmployeeCodes(accepted.length);
  const today = todayKey();
  const prepared = accepted.map(({ row, index, email, department }, i) => ({
    employeeCode: codes[i],
    firstName: row.firstName,
    lastName: row.lastName,
    email,
    phone: row.phone ?? '',
    department: department._id,
    // Required by the import schema; never invented here.
    designation: row.designation,
    employmentType: row.employmentType,
    status: row.status,
    joinDate: row.joinDate,
    exitDate: row.exitDate ?? null,
    resignationDate: row.resignationDate ?? null,
    noticePeriodDays: row.noticePeriodDays ?? null,
    isProbation: row.isProbation === true,
    probationEndDate: row.probationEndDate ?? null,
    confirmationDate: row.confirmationDate ?? null,
    baseSalary: row.baseSalary,
    location: row.location ?? '',
    timeline: [
      {
        id: `tl-import-${Date.now()}-${index}`,
        title: 'Imported via CSV',
        date: today,
        category: 'onboarding',
        description: 'Employee profile created through bulk CSV import.',
        author: actorName,
      },
    ],
  }));

  const session = await mongoose.startSession();
  let inserted = [];
  try {
    await session.withTransaction(async () => {
      inserted = await Employee.insertMany(prepared, { session, ordered: true });
    });
  } finally {
    await session.endSession();
  }

  await recalculateAllHeadcounts();
  await recomputeAllocation({ employeeIds: inserted.map((doc) => doc._id) });
  return { importedCount: inserted.length, employees: inserted.map((doc) => present(doc)) };
}

/**
 * One status for many employees, all-or-nothing. A move to Separated or
 * Notice Period needs its dates (and, for Separated, a reason) in the request —
 * one set for everyone selected; an employee left without a required field is
 * refused by name, and nothing is written.
 */
export async function bulkUpdateStatus(ids, status, details = {}) {
  const employees = await Employee.find({ _id: { $in: ids } });
  if (employees.length !== ids.length) {
    throw ApiError.badRequest('One or more of the selected employees could not be found.');
  }

  const supplied = Object.fromEntries(
    ['separationReason', 'exitDate', 'resignationDate'].filter((f) => details[f] !== undefined && details[f] !== '').map((f) => [f, details[f]])
  );

  // Validate every transition and resulting state first so the operation is all-or-nothing.
  const blocked = [];
  const updates = new Map();
  for (const employee of employees) {
    try {
      assertValidStatusTransition(employee.status, status);
      let next;
      if (status === SEPARATED) next = employee.status === SEPARATED ? {} : separationDetails(supplied, employee);
      else if (status === 'Active' && employee.status === NOTICE_PERIOD) next = { status, resignationDate: null, exitDate: null };
      else next = { status, ...supplied };
      assertEmploymentState(employmentStateOf({ ...employmentStateOf(employee), ...next }));
      updates.set(String(employee._id), next);
    } catch (err) {
      blocked.push({ employee: employee.employeeCode, message: err.message });
    }
  }
  if (blocked.length) {
    throw ApiError.unprocessable('Some employees cannot move to the requested status. No changes were applied.', blocked);
  }

  const separated = status === SEPARATED
    ? employees.filter((e) => e.status !== SEPARATED).map((e) => String(e._id))
    : [];

  const session = await mongoose.startSession();
  let modifiedCount = 0;
  try {
    await session.withTransaction(async () => {
      modifiedCount = 0;
      for (const [id, next] of updates) {
        if (!Object.keys(next).length) continue;
        const result = await Employee.updateOne({ _id: id }, { $set: next }, { session });
        modifiedCount += result.modifiedCount;
      }
      if (separated.length) await applySeparationSideEffects(separated, session);
    });
  } finally {
    await session.endSession();
  }

  await recalculateAllHeadcounts();
  await recomputeAllocation({ employeeIds: [...updates.keys()] });
  return { modifiedCount };
}

/**
 * Moves employees to one department, recording a transfer on each timeline
 * exactly as a single edit does. Returns the per-employee before/after
 * department so the controller can write the audit diff.
 */
export async function bulkUpdateDepartment(ids, departmentId, actorName = 'System') {
  const target = await assertDepartmentExists(departmentId);
  const employees = await Employee.find({ _id: { $in: ids } }).populate('department', 'name');
  if (employees.length !== ids.length) {
    throw ApiError.badRequest('One or more of the selected employees could not be found.');
  }

  const movers = employees.filter((e) => String(e.department?._id ?? e.department) !== String(target._id));
  const transfers = movers.map((e) => ({
    id: String(e._id),
    employeeCode: e.employeeCode,
    from: e.department?.name ?? 'Unassigned',
    to: target.name,
  }));
  const today = todayKey();

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      for (const [i, employee] of movers.entries()) {
        const previousName = transfers[i].from;
        employee.department = target._id;
        employee.timeline.unshift({
          id: `tl-${Date.now()}-${i}`,
          title: 'Department Transferred',
          date: today,
          category: 'general',
          description: `Transferred from ${previousName} to ${target.name}.`,
          author: actorName,
        });
        await employee.save({ session });
      }
    });
  } finally {
    await session.endSession();
  }

  await recalculateAllHeadcounts();
  return { modifiedCount: movers.length, transfers };
}

export async function getDirectReports(managerId, { access = null } = {}) {
  const docs = await Employee.find({ manager: managerId, status: { $ne: SEPARATED } })
    .populate('department', 'name code')
    .lean();
  return docs.map((doc) => (access ? presentFor(doc, access) : present(doc, { includeSensitive: false })));
}

export async function addTimelineEvent(id, event) {
  const employee = await Employee.findById(id);
  if (!employee) throw ApiError.notFound(`No employee exists with id "${id}".`);
  employee.timeline.unshift({ id: `tl-${Date.now()}`, ...event });
  await employee.save();
  return present(employee);
}

export default {
  list, listOptions, getById, create, update, remove, bulkImport, bulkUpdateStatus,
  bulkUpdateDepartment, getDirectReports, recalculateHeadcount, recalculateAllHeadcounts,
  present, presentDirectory, presentFor, resolveEmployeeAccess, hasFullAccess,
  assertValidStatusTransition, addTimelineEvent, nextEmployeeCode, reserveEmployeeCodes,
  applySeparationSideEffects,
};
