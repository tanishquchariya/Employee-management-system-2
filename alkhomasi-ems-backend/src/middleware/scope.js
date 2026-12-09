import { Employee } from '../models/employee.model.js';
import { ApiError } from '../utils/ApiError.js';
import { userHasPermission, roleExplicitlyHasPermission } from './rbac.middleware.js';
import { PERMISSIONS, ROLES } from '../config/permissions.js';
import { tagDenial } from './authorizationAudit.js';

/**
 * Data scoping.
 *
 * Before this existed, every module computed its own notion of "what may this
 * caller see" and wired it into exactly one handler — usually `list`. The
 * detail, report and calendar handlers alongside it did not call it, so a plain
 * employee could read a colleague's leave request, the company attendance
 * report and the org-wide payroll summary.
 *
 * A single resolver gives new endpoints one correct thing to call, and makes
 * the negative-path tests a scope-by-endpoint grid that can be filled in
 * mechanically rather than remembered.
 *
 * Scope is derived from PERMISSIONS ONLY — never from role names. A role-name
 * check here would reintroduce exactly the coupling this module exists to
 * remove. If a role needs a narrower scope than its permissions imply, it needs
 * its own permission (e.g. `leave.view_team`), not a special case below.
 */

export const SCOPE_ALL = 'all';
export const SCOPE_DEPARTMENT = 'department';
export const SCOPE_SELF = 'self';

/**
 * Per-domain permission tiers, widest first.
 *
 * `organisation` grants an unrestricted read. `department` restricts to the
 * caller's own department. Anything else falls through to self-only, which is
 * the safe default: a permission not listed here can never widen a scope.
 */
const DOMAIN_TIERS = {
  leave: {
    organisation: [PERMISSIONS.LEAVE_APPROVE],
    department: [PERMISSIONS.LEAVE_APPROVE_DEPT],
  },
  attendance: {
    organisation: [PERMISSIONS.ATTENDANCE_VIEW, PERMISSIONS.ATTENDANCE_MANAGE],
    department: [PERMISSIONS.ATTENDANCE_VIEW_DEPT],
  },
  /**
   * Reading the employee directory.
   *
   * Deliberately NOT department-scoped: anyone holding `employees.view` sees
   * everyone, but only as the basic directory (employee.service
   * DIRECTORY_FIELDS) unless they hold `employees.view_full` or a relationship
   * to the person (self, manager chain, department head).
   */
  employees: {
    organisation: [PERMISSIONS.EMPLOYEES_VIEW],
    department: [],
  },

  /**
   * Modifying employee records, and reading reporting lines.
   *
   * This IS scoped: editing or terminating someone, or enumerating their
   * reports, is a management action over a specific person. `narrowedBy` is
   * evaluated before `organisation`, so a Department Manager holding both
   * `employees.view` and `employees.view_dept` resolves to department scope.
   */
  employeesWrite: {
    narrowedBy: [PERMISSIONS.EMPLOYEES_SCOPE_DEPT],
    organisation: [PERMISSIONS.EMPLOYEES_EDIT, PERMISSIONS.EMPLOYEES_VIEW],
    department: [],
  },
  payroll: {
    organisation: [PERMISSIONS.PAYROLL_VIEW],
    department: [],
  },
  performance: {
    organisation: [PERMISSIONS.PERFORMANCE_VIEW, PERMISSIONS.PERFORMANCE_MANAGE],
    department: [PERMISSIONS.PERFORMANCE_MANAGE_DEPT],
  },
};

/**
 * `leave.view` deliberately does NOT grant an organisation-wide leave scope.
 *
 * Every role including Employee holds it, because it is what lets someone read
 * their own leave records. Treating it as "may read all leave" is precisely the
 * bug that let an employee read a colleague's request and reason. Org-wide
 * leave reads require `leave.approve`; department reads require
 * `leave.approve_dept`.
 */

async function highestTier(user, domain) {
  const tiers = DOMAIN_TIERS[domain];
  if (!tiers) throw ApiError.internal(`No scope rules are defined for the "${domain}" domain.`);

  /*
   * Defence in depth: a role that bypasses permission checks is unrestricted,
   * and must never be narrowed. The explicit-grant check below is the actual
   * fix — this is the second line, so that a future narrowing rule added
   * without that discipline still cannot confine an unrestricted role.
   */
  if (user.role === ROLES.SUPER_ADMIN) return SCOPE_ALL;

  /*
   * Department permissions are checked FIRST for domains that declare them, so
   * holding both the organisation and department permission resolves to the
   * narrower of the two rather than the wider.
   *
   * Matched with `roleExplicitlyHasPermission`, NOT `userHasPermission`: a
   * narrowing permission must only narrow a role it was actually granted to.
   * Using the bypass-aware check meant every bypass role matched every
   * narrowing rule and confined itself — Super Admin could not edit or delete
   * an employee outside its own department, while create stayed global because
   * it resolves no scope at all.
   */
  for (const permission of tiers.narrowedBy ?? []) {
    if (await roleExplicitlyHasPermission(user, permission)) return SCOPE_DEPARTMENT;
  }
  for (const permission of tiers.organisation ?? []) {
    if (await userHasPermission(user, permission)) return SCOPE_ALL;
  }
  for (const permission of tiers.department ?? []) {
    if (await userHasPermission(user, permission)) return SCOPE_DEPARTMENT;
  }
  return SCOPE_SELF;
}

/**
 * Resolves the narrowest scope the caller is entitled to for a domain.
 *
 * The department id always comes from the caller's own employee record, never
 * from the query string — otherwise a department-scoped caller could simply ask
 * for another department's data.
 */
export async function resolveDataScope(req, domain) {
  if (!req.user) throw ApiError.unauthorized('Authentication is required.');

  const kind = await highestTier(req.user, domain);

  if (kind === SCOPE_ALL) {
    return { kind, departmentId: null, employeeId: req.user.employeeId ?? null };
  }

  if (!req.user.employeeId) {
    // No linked employee record means there is no "own" data to fall back to.
    throw tagDenial(
      ApiError.forbidden('Your account is not linked to an employee record, so no records are visible to you.'),
      { failureReason: 'NO_LINKED_EMPLOYEE', subject: `${domain} data`, scope: { kind } }
    );
  }

  if (kind === SCOPE_DEPARTMENT) {
    const self = await Employee.findById(req.user.employeeId).select('department').lean();
    if (!self?.department) {
      throw tagDenial(
        ApiError.forbidden('Your employee record is not assigned to a department.'),
        { failureReason: 'NO_DEPARTMENT_ASSIGNED', subject: `${domain} data`, scope: { kind, employeeId: req.user.employeeId } }
      );
    }
    return { kind, departmentId: String(self.department), employeeId: String(req.user.employeeId) };
  }

  return { kind: SCOPE_SELF, departmentId: null, employeeId: String(req.user.employeeId) };
}

/*
 * The four refusals below ARE audited, without either function receiving a
 * request.
 *
 * Both take a resolved `scope` object by design, so services can call them.
 * Rather than thread `req` through five service signatures to reach the one
 * refusal that needs it, each throw is TAGGED and the error middleware — which
 * has `req` by definition — records it. Same shape as `withAuditReason` on a
 * failed login: the code that knows why and the code that holds the request
 * are in different places, so the reason travels with the error.
 *
 * These are the most interesting denials in the system: they fire when someone
 * reaches past the UI for another department's or another person's record.
 */

/**
 * Narrows a Mongoose filter to the caller's scope.
 *
 * A client-supplied `departmentId` is INTERSECTED, not overridden: a
 * department-scoped caller asking for a department that is not theirs is
 * rejected rather than silently given their own. Silent narrowing would hide
 * integration bugs — a frontend sending the wrong department would appear to
 * work while showing the wrong data.
 *
 * `employeeField` is the path holding the employee reference on the collection
 * being queried ('employee' on most, '_id' on Employee itself).
 */
export async function applyScopeToFilter(filter = {}, scope, options = {}) {
  const { employeeField = 'employee', requestedDepartmentId = null } = options;
  const next = { ...filter };

  if (scope.kind === SCOPE_ALL) {
    if (requestedDepartmentId) {
      await restrictToDepartment(next, requestedDepartmentId, employeeField);
    }
    return next;
  }

  if (scope.kind === SCOPE_DEPARTMENT) {
    if (requestedDepartmentId && String(requestedDepartmentId) !== String(scope.departmentId)) {
      throw tagDenial(
        ApiError.forbidden('You may only view records for your own department.'),
        {
          failureReason: 'CROSS_DEPARTMENT_REQUEST',
          subject: 'records for another department',
          scope,
          requested: { departmentId: requestedDepartmentId },
        }
      );
    }
    await restrictToDepartment(next, scope.departmentId, employeeField);
    return next;
  }

  next[employeeField] = scope.employeeId;
  return next;
}

/** Resolves a department to its members and constrains the filter to them. */
async function restrictToDepartment(filter, departmentId, employeeField) {
  if (employeeField === '_id') {
    filter.department = departmentId;
    return;
  }
  const members = await Employee.find({ department: departmentId }).select('_id').lean();
  filter[employeeField] = { $in: members.map((m) => m._id) };
}

/**
 * Guards a single-record read or write.
 *
 * Throws 403 — deliberately not 404. Returning "not found" for a record that
 * exists leaks its existence through timing and makes genuine missing-record
 * bugs indistinguishable from permission failures.
 */
export async function assertInScope(scope, employeeId, subject = 'record') {
  if (scope.kind === SCOPE_ALL) return;

  if (!employeeId) {
    throw tagDenial(
      ApiError.forbidden(`You are not permitted to view this ${subject}.`),
      { failureReason: 'UNRESOLVED_SUBJECT', subject: `a ${subject}`, scope }
    );
  }

  if (scope.kind === SCOPE_SELF) {
    if (String(employeeId) !== String(scope.employeeId)) {
      throw tagDenial(
        ApiError.forbidden(`You may only view your own ${subject}.`),
        { failureReason: 'CROSS_EMPLOYEE_REQUEST', subject: `another employee's ${subject}`, scope, requested: { employeeId } }
      );
    }
    return;
  }

  // Department scope: the record's owner must sit in the caller's department.
  if (String(employeeId) === String(scope.employeeId)) return;

  const owner = await Employee.findById(employeeId).select('department').lean();
  if (!owner || String(owner.department) !== String(scope.departmentId)) {
    throw tagDenial(
      ApiError.forbidden(`You may only view ${subject}s for your own department.`),
      {
        failureReason: 'CROSS_DEPARTMENT_SUBJECT',
        subject: `a ${subject} belonging to another department`,
        scope,
        requested: { employeeId, departmentId: owner?.department },
      }
    );
  }
}

/** True when the caller may read anything in the domain. */
export function isOrgWide(scope) {
  return scope.kind === SCOPE_ALL;
}

export default { resolveDataScope, applyScopeToFilter, assertInScope, isOrgWide, SCOPE_ALL, SCOPE_DEPARTMENT, SCOPE_SELF };
