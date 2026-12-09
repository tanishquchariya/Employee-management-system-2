import * as employeeService from './employee.service.js';
import * as audit from '../audit/audit.service.js';
import { recordSensitiveRead } from '../audit/sensitiveRead.js';
import { SENSITIVE_EMPLOYEE_FIELDS } from '../../config/sensitiveFields.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';
import { sendSuccess, sendCreated, sendPaginated } from '../../utils/ApiResponse.js';
import { userHasPermission } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS } from '../../config/permissions.js';
import { resolveDataScope, assertInScope, SCOPE_DEPARTMENT } from '../../middleware/scope.js';

/**
 * Department-scoped callers (holders of `employees.view_dept`) are confined to
 * their own department. Resolved server-side from the caller's employee record,
 * never from a query param.
 */
async function resolveDepartmentRestriction(req) {
  const scope = await resolveDataScope(req, 'employeesWrite');
  return scope.kind === SCOPE_DEPARTMENT ? scope.departmentId : null;
}

/** Every id in a bulk request must be inside the caller's write scope. */
async function assertAllInScope(req, ids) {
  const scope = await resolveDataScope(req, 'employeesWrite');
  for (const id of ids) await assertInScope(scope, id, 'employee');
}

export const list = asyncHandler(async (req, res) => {
  const includeSensitive = await userHasPermission(req.user, PERMISSIONS.EMPLOYEES_VIEW_SALARY);
  // Ordering by salary ranks people by pay, which is the salary itself.
  if (req.query.sortBy === 'baseSalary' && !includeSensitive) {
    throw ApiError.forbidden('Sorting by salary requires the "View Compensation Data" permission.');
  }
  const restrictToDepartment = await resolveDepartmentRestriction(req);
  const access = await employeeService.resolveEmployeeAccess(req.user);

  const { data, meta } = await employeeService.list(req.query, { includeSensitive, restrictToDepartment, access });

  /*
   * Recorded only when the service actually returned compensation fields,
   * coalesced per actor because the list is paged.
   */
  if (includeSensitive) {
    await recordSensitiveRead(req, {
      action: 'employee.salary_list_read',
      module: 'Employees',
      entityType: 'Employee',
      fields: SENSITIVE_EMPLOYEE_FIELDS,
      description: `Read the employee directory including compensation and bank fields (${data.length} record(s) in this page).`,
      coalesceKey: `employee-list:${req.user?.id ?? 'anonymous'}`,
    });
  }

  return sendPaginated(res, { data, meta, message: 'Employees retrieved successfully.' });
});

/** Picker rows for selects and autocompletes; scoped exactly like the list. */
export const options = asyncHandler(async (req, res) => {
  const restrictToDepartment = await resolveDepartmentRestriction(req);
  const data = await employeeService.listOptions(req.query, { restrictToDepartment });
  return sendSuccess(res, { message: 'Employee options retrieved.', data });
});

export const getById = asyncHandler(async (req, res) => {
  // Directory read for everyone holding `employees.view`; the full record only
  // for self, `employees.view_full`, the manager chain and the department head.
  const ownRecord = String(req.user.employeeId) === String(req.params.id);
  const access = await employeeService.resolveEmployeeAccess(req.user);
  const salaryVisible =
    (await userHasPermission(req.user, PERMISSIONS.EMPLOYEES_VIEW_SALARY)) || ownRecord;

  const employee = await employeeService.getById(req.params.id, { includeSensitive: salaryVisible, access });
  // What the service actually returned: a directory entry carries no salary fields.
  const includeSensitive = salaryVisible && employee.accessLevel !== 'directory';

  // Not coalesced: a single record read names a specific person.
  if (includeSensitive) {
    await recordSensitiveRead(req, {
      action: 'employee.salary_read',
      module: 'Employees',
      entityType: 'Employee',
      entityId: employee.id,
      subjectName: `${employee.fullName} (${employee.employeeCode})`,
      fields: SENSITIVE_EMPLOYEE_FIELDS,
      ownRecord,
    });
  }

  return sendSuccess(res, { message: 'Employee retrieved successfully.', data: employee });
});

export const create = asyncHandler(async (req, res) => {
  const scope = await resolveDataScope(req, 'employeesWrite');
  if (scope.kind === SCOPE_DEPARTMENT && String(req.body.departmentId) !== String(scope.departmentId)) {
    throw ApiError.forbidden('You may only add employees to your own department.');
  }
  const employee = await employeeService.create(req.body, req.user.name);

  await audit.record(req, {
    action: 'employee.create',
    module: 'Employees',
    entityType: 'Employee',
    entityId: employee.id,
    description: `Created employee ${employee.fullName} (${employee.employeeCode}).`,
  });

  return sendCreated(res, employee, 'Employee created successfully.');
});

export const update = asyncHandler(async (req, res) => {
  const scope = await resolveDataScope(req, 'employeesWrite');
  await assertInScope(scope, req.params.id, 'employee');
  // As in the bulk move: a department-scoped editor cannot move someone out of their department.
  if (scope.kind === SCOPE_DEPARTMENT && req.body.departmentId && String(req.body.departmentId) !== String(scope.departmentId)) {
    throw ApiError.forbidden('You may only assign employees to your own department.');
  }

  const before = await employeeService.getById(req.params.id);
  const canEditSalary = await userHasPermission(req.user, PERMISSIONS.EMPLOYEES_VIEW_SALARY);
  const employee = await employeeService.update(req.params.id, req.body, req.user.name, { canEditSalary });

  await audit.record(req, {
    action: 'employee.update',
    module: 'Employees',
    entityType: 'Employee',
    entityId: employee.id,
    description: `Updated employee ${employee.fullName} (${employee.employeeCode}).`,
    // The request names the edited fields; `audit.diff` intersects them with
    // the server-built keys, so it can only narrow. Sensitive values are
    // reduced to `{ changed: true }` by `audit.record`.
    changes: audit.diff(before, employee, Object.keys(req.body)),
  });

  return sendSuccess(res, { message: 'Employee updated successfully.', data: employee });
});

export const remove = asyncHandler(async (req, res) => {
  const scope = await resolveDataScope(req, 'employeesWrite');
  await assertInScope(scope, req.params.id, 'employee');

  const before = await employeeService.getById(req.params.id);
  const result = await employeeService.remove(req.params.id, {
    mode: req.query.mode,
    actorName: req.user.name,
    separation: {
      separationReason: req.query.separationReason,
      exitDate: req.query.exitDate,
      resignationDate: req.query.resignationDate,
    },
  });

  await audit.record(req, {
    action: req.query.mode === 'hard' ? 'employee.delete' : 'employee.separate',
    module: 'Employees',
    entityType: 'Employee',
    entityId: req.params.id,
    description: `${req.query.mode === 'hard' ? 'Permanently deleted' : 'Separated'} employee ${before.fullName} (${before.employeeCode}).`,
    severity: 'warning',
  });

  return sendSuccess(res, {
    message:
      result.mode === 'hard'
        ? 'Employee record permanently deleted.'
        : 'Employee separated. Their login is deactivated and historical records are preserved.',
    data: result,
  });
});

export const bulkImport = asyncHandler(async (req, res) => {
  const result = await employeeService.bulkImport(req.body.employees, req.user.name);

  await audit.record(req, {
    action: 'employee.bulk_import',
    module: 'Employees',
    description: `Imported ${result.importedCount} employee record(s) via CSV.`,
  });

  return sendCreated(res, result, `${result.importedCount} employee(s) imported successfully.`);
});

export const bulkUpdateStatus = asyncHandler(async (req, res) => {
  await assertAllInScope(req, req.body.ids);
  const { ids, status, ...details } = req.body;
  const result = await employeeService.bulkUpdateStatus(ids, status, details);

  await audit.record(req, {
    action: 'employee.bulk_status',
    module: 'Employees',
    description: `Set status "${req.body.status}" on ${result.modifiedCount} employee(s).`,
    severity: 'warning',
  });

  return sendSuccess(res, {
    message: `${result.modifiedCount} employee record(s) updated to "${req.body.status}".`,
    data: result,
  });
});

export const bulkUpdateDepartment = asyncHandler(async (req, res) => {
  await assertAllInScope(req, req.body.ids);
  // A department-scoped caller may not move people out of their department.
  const scope = await resolveDataScope(req, 'employeesWrite');
  if (scope.kind === SCOPE_DEPARTMENT && String(req.body.departmentId) !== String(scope.departmentId)) {
    throw ApiError.forbidden('You may only assign employees to your own department.');
  }

  const { modifiedCount, transfers } = await employeeService.bulkUpdateDepartment(
    req.body.ids, req.body.departmentId, req.user.name
  );

  // One row per person, carrying the same department diff a single transfer records.
  for (const transfer of transfers) {
    await audit.record(req, {
      action: 'employee.bulk_department',
      module: 'Employees',
      entityType: 'Employee',
      entityId: transfer.id,
      description: `Transferred employee ${transfer.employeeCode} from ${transfer.from} to ${transfer.to} (bulk reassignment of ${modifiedCount}).`,
      changes: { departmentName: { from: transfer.from, to: transfer.to } },
    });
  }

  return sendSuccess(res, { message: `${modifiedCount} employee(s) reassigned.`, data: { modifiedCount } });
});

export const directReports = asyncHandler(async (req, res) => {
  const scope = await resolveDataScope(req, 'employeesWrite');
  await assertInScope(scope, req.params.id, 'employee');

  const access = await employeeService.resolveEmployeeAccess(req.user);
  const reports = await employeeService.getDirectReports(req.params.id, { access });
  return sendSuccess(res, { message: 'Direct reports retrieved.', data: reports });
});

export default {
  list, options, getById, create, update, remove, bulkImport, bulkUpdateStatus, bulkUpdateDepartment, directReports,
};
