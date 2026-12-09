import * as departmentService from './department.service.js';
import * as audit from '../audit/audit.service.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess, sendCreated, sendPaginated } from '../../utils/ApiResponse.js';
import { userHasPermission } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS } from '../../config/permissions.js';
import { resolveEmployeeAccess } from '../employees/employee.service.js';
import { ApiError } from '../../utils/ApiError.js';
import { resolveBudgetAccess } from './department.budget.js';

/** Head email is contact data: only for callers inside the employee directory. */
const canSeeHeadEmail = (req) => userHasPermission(req.user, PERMISSIONS.EMPLOYEES_VIEW);

export const list = asyncHandler(async (req, res) => {
  const budgetAccess = await resolveBudgetAccess(req.user);
  // Sorting by budget would leak the order of figures the caller cannot see.
  if (req.query.sortBy === 'annualBudget' && !budgetAccess.all) {
    throw ApiError.forbidden('Sorting by budget requires the "Manage Departments" or "View Compensation Data" permission.');
  }
  const { data, meta } = await departmentService.list(req.query, { includeHeadEmail: await canSeeHeadEmail(req), budgetAccess });
  return sendPaginated(res, { data, meta, message: 'Departments retrieved successfully.' });
});

export const getById = asyncHandler(async (req, res) => {
  const department = await departmentService.getById(req.params.id, {
    includeHeadEmail: await canSeeHeadEmail(req),
    budgetAccess: await resolveBudgetAccess(req.user),
  });
  return sendSuccess(res, { message: 'Department retrieved successfully.', data: department });
});

export const create = asyncHandler(async (req, res) => {
  const department = await departmentService.create(req.body);
  await audit.record(req, {
    action: 'department.create',
    module: 'Departments',
    entityType: 'Department',
    entityId: department.id,
    description: `Created department "${department.name}" (${department.code}).`,
  });
  return sendCreated(res, department, 'Department created successfully.');
});

export const update = asyncHandler(async (req, res) => {
  const before = await departmentService.getById(req.params.id);
  const department = await departmentService.update(req.params.id, req.body);
  await audit.record(req, {
    action: 'department.update',
    module: 'Departments',
    entityType: 'Department',
    entityId: department.id,
    description: `Updated department "${department.name}".`,
    // See employee.controller and audit.diff: the request narrows, the server's
    // own object decides what a field IS.
    changes: audit.diff(before, department, Object.keys(req.body)),
  });
  return sendSuccess(res, { message: 'Department updated successfully.', data: department });
});

export const remove = asyncHandler(async (req, res) => {
  const before = await departmentService.getById(req.params.id);
  const result = await departmentService.remove(req.params.id, {
    transferToDepartmentId: req.query.transferToDepartmentId,
  });

  await audit.record(req, {
    action: 'department.delete',
    module: 'Departments',
    entityType: 'Department',
    entityId: req.params.id,
    description: `Deleted department "${before.name}".` +
      (result.reassignedCount ? ` ${result.reassignedCount} employee(s) moved to "${result.transferredTo}".` : ''),
    severity: 'warning',
  });

  return sendSuccess(res, {
    message: result.reassignedCount
      ? `Department deleted. ${result.reassignedCount} employee(s) were reassigned to "${result.transferredTo}".`
      : 'Department deleted successfully.',
    data: result,
  });
});

export const employees = asyncHandler(async (req, res) => {
  const access = await resolveEmployeeAccess(req.user);
  const fullRoster = access.all || access.headedDepartmentIds.has(String(req.params.id));
  const { data, meta } = await departmentService.getEmployees(req.params.id, req.query, { fullRoster });
  return sendPaginated(res, { data, meta, message: 'Department members retrieved.' });
});

export const analytics = asyncHandler(async (req, res) => {
  const data = await departmentService.getAnalytics(req.params.id, {
    includeSalary: await userHasPermission(req.user, PERMISSIONS.EMPLOYEES_VIEW_SALARY),
    includeHeadEmail: await canSeeHeadEmail(req),
    budgetAccess: await resolveBudgetAccess(req.user),
  });
  return sendSuccess(res, { message: 'Department analytics computed.', data });
});

export default { list, getById, create, update, remove, employees, analytics };
