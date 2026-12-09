import * as service from './leave.service.js';
import * as audit from '../audit/audit.service.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess, sendCreated, sendPaginated } from '../../utils/ApiResponse.js';
import { userHasPermission } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS } from '../../config/permissions.js';
import { ApiError } from '../../utils/ApiError.js';
import { Employee } from '../../models/employee.model.js';
import { resolveDataScope, assertInScope, SCOPE_SELF, SCOPE_DEPARTMENT } from '../../middleware/scope.js';

/**
 * Translates the shared scope object into the shape leave.service expects.
 * The service keeps its existing `restrictTo*` interface; only the derivation
 * moved, so one resolver now governs every handler in this file rather than
 * just `list`.
 */
function toServiceScope(scope) {
  if (scope.kind === SCOPE_DEPARTMENT) return { restrictToDepartment: scope.departmentId };
  if (scope.kind === SCOPE_SELF) return { restrictToEmployee: scope.employeeId };
  return {};
}

export const list = asyncHandler(async (req, res) => {
  const scope = await resolveDataScope(req, 'leave');
  let serviceScope = toServiceScope(scope);
  // "scope=own" lets a privileged user deliberately narrow to their own records.
  if (req.query.scope === 'own' && req.user.employeeId) serviceScope = { restrictToEmployee: req.user.employeeId };

  const { data, meta } = await service.list(req.query, serviceScope);
  return sendPaginated(res, { data, meta, message: 'Leave requests retrieved.' });
});

export const getById = asyncHandler(async (req, res) => {
  const request = await service.getById(req.params.id);
  // Previously gated on LEAVE_VIEW, which every role holds — so the check was
  // structurally dead and any employee could read any request, reason included.
  const scope = await resolveDataScope(req, 'leave');
  await assertInScope(scope, request.employeeId, 'leave request');
  return sendSuccess(res, { message: 'Leave request retrieved.', data: request });
});

export const create = asyncHandler(async (req, res) => {
  const canApplyForOthers = await userHasPermission(req.user, PERMISSIONS.LEAVE_APPROVE);
  const targetId = canApplyForOthers && req.body.employeeId ? req.body.employeeId : req.user.employeeId;

  if (!targetId) throw ApiError.badRequest('Your account is not linked to an employee record.');

  const employee = await Employee.findById(targetId);
  if (!employee) throw ApiError.notFound('The employee for this request could not be found.');
  if (employee.status === 'Separated') {
    throw ApiError.badRequest('Leave cannot be applied for a separated employee.');
  }

  const { request, calculatedDays, rule, yearSplit, backDated, noticeRule } = await service.create({ employee, payload: req.body });

  const dmy = (d) => String(d).split('-').reverse().join('/');
  const split = yearSplit.length > 1 ? ` Charged per leave year: ${yearSplit.map((e) => `${e.days} day(s) to ${e.year}`).join(', ')}.` : '';
  const backDatedNote = backDated
    ? ` Back-dated: starts ${dmy(request.startDate)}, before the day it was submitted${noticeRule ? `; ${noticeRule}` : ''}.`
    : '';
  await audit.record(req, {
    action: 'leave.apply',
    module: 'Leave',
    entityType: 'LeaveRequest',
    entityId: request.id,
    description: `${rule.name} requested for ${request.startDate} to ${request.endDate} (${calculatedDays} day(s)).${split}${backDatedNote}`,
    // A back-dated request skipped the notice rule; the trail flags it as the approver sees it.
    severity: backDated ? 'warning' : 'info',
  });

  return sendCreated(
    res,
    request,
    `Leave application submitted for ${calculatedDays} working day(s).${backDated ? ' It is back-dated, so your approver will see it flagged.' : ''}`
  );
});

export const decide = asyncHandler(async (req, res) => {
  const canApproveOrgWide = await userHasPermission(req.user, PERMISSIONS.LEAVE_APPROVE);
  const canApproveDept = await userHasPermission(req.user, PERMISSIONS.LEAVE_APPROVE_DEPT);

  if (!canApproveOrgWide && !canApproveDept) {
    throw ApiError.forbidden('You are not authorised to approve or reject leave requests.');
  }
  // Only org-wide approvers may act at the HR stage.
  if (req.body.stage === 'HR' && !canApproveOrgWide) {
    throw ApiError.forbidden('Only HR-level approvers may complete the HR approval stage.');
  }

  // Read through the same presenter the decision returns, so the transition
  // diffs in one namespace.
  const before = await service.getById(req.params.id);

  const request = await service.decide({
    id: req.params.id,
    stage: req.body.stage,
    action: req.body.action,
    approver: req.user,
    comments: req.body.comments,
    rejectionReason: req.body.rejectionReason,
    canApproveOrgWide,
  });

  await audit.record(req, {
    action: `leave.${req.body.action.toLowerCase()}`,
    module: 'Leave',
    entityType: 'LeaveRequest',
    entityId: request.id,
    description: `${req.body.stage} ${req.body.action.toLowerCase()}d leave for ${request.employeeName}. Status is now ${request.status}.`,
    severity: req.body.action === 'Reject' ? 'warning' : 'info',
    /*
     * The transition, plus the reason a rejection was given.
     *
     * The action itself is already `leave.approve` / `leave.reject` — built
     * from `req.body.action`, which is why a scan for `action: '...'` literals
     * does not find these two. Worth knowing for anything that tries to
     * enumerate the action vocabulary statically: it cannot.
     */
    changes: audit.diff(
      before,
      request,
      ['status', 'approvalStage', 'rejectionReason', 'approverName', 'decidedAt']
    ),
  });

  return sendSuccess(res, { message: `Leave request status updated to "${request.status}".`, data: request });
});

export const cancel = asyncHandler(async (req, res) => {
  const canManageAll = await userHasPermission(req.user, PERMISSIONS.LEAVE_APPROVE);
  const before = await service.getById(req.params.id);
  const request = await service.cancel({ id: req.params.id, actor: req.user, canManageAll });

  await audit.record(req, {
    action: 'leave.cancel',
    module: 'Leave',
    entityType: 'LeaveRequest',
    entityId: request.id,
    description: `Leave request for ${request.employeeName} was withdrawn`
      + `${before?.status ? ` from "${before.status}"` : ''}.`,
    // Withdrawing an APPROVED request returns the days to the balance, which
    // is a quota change rather than a form edit.
    severity: before?.status === 'Approved' ? 'warning' : 'info',
    changes: audit.diff(before, request, ['status', 'cancelledAt', 'cancelledByName']),
  });

  return sendSuccess(res, { message: 'Leave request withdrawn.', data: request });
});

export const addComment = asyncHandler(async (req, res) => {
  // Same scope as reading the request: the response carries the whole request, reason included.
  const existing = await service.getById(req.params.id);
  const scope = await resolveDataScope(req, 'leave');
  await assertInScope(scope, existing.employeeId, 'leave request');

  const request = await service.addComment({ id: req.params.id, author: req.user, comment: req.body.comment });

  /*
   * The comment TEXT is not recorded. A leave request's comment thread is the
   * conversation between an employee and their approver — often the reason for
   * the leave — and copying it into a collection with a broader readership than
   * the leave module changes who can read it. The row records that a comment
   * was added, by whom, on whose request.
   *
   * Logged at all because a comment mutates a leave record that is otherwise
   * append-controlled, and because the thread is what an approval decision
   * gets justified by after the fact.
   */
  await audit.record(req, {
    action: 'leave.comment_add',
    module: 'Leave',
    entityType: 'LeaveRequest',
    entityId: request.id,
    description: `Added a comment to the leave request for ${request.employeeName}.`,
  });

  return sendSuccess(res, { message: 'Comment added.', data: request });
});

export const balances = asyncHandler(async (req, res) => {
  const scope = await resolveDataScope(req, 'leave');
  const employeeId = req.query.employeeId || req.user.employeeId;
  if (!employeeId) throw ApiError.badRequest('Your account is not linked to an employee record.');

  // Reading someone else's balances is a scoped read, not a free one.
  await assertInScope(scope, employeeId, 'leave balance');

  const data = await service.getBalances(employeeId, req.query.year);
  return sendSuccess(res, { message: 'Leave balances calculated.', data });
});

/* ---------------------------------------------- opening carry-forward balances */

const dmyName = (employee) => (employee ? `${employee.firstName} ${employee.lastName} (${employee.employeeCode})` : 'an employee');

/** One employee's start-year opening balances; a scoped read like their balances. */
export const openingBalances = asyncHandler(async (req, res) => {
  const scope = await resolveDataScope(req, 'leave');
  const employeeId = req.query.employeeId || req.user.employeeId;
  if (!employeeId) throw ApiError.badRequest('Your account is not linked to an employee record.');
  await assertInScope(scope, employeeId, 'leave balance');
  const data = await service.getOpeningBalances(employeeId);
  return sendSuccess(res, { message: 'Opening balances retrieved.', data });
});

/** A balance change on oneself needs a second person, as a leave decision does. */
function assertNotSelf(req, employeeId) {
  if (req.user.employeeId && String(req.user.employeeId) === String(employeeId)) {
    throw ApiError.forbidden('You cannot record your own opening carry-forward; another HR administrator must.');
  }
}

export async function auditOpening(req, { before, after, rule, employee }, { bulk = false } = {}) {
  const typeName = rule?.name ?? after?.leaveType ?? before?.leaveType;
  const year = after?.year ?? before?.year;
  await audit.record(req, {
    action: after ? 'leave.opening_balance_set' : 'leave.opening_balance_clear',
    module: 'Leave',
    entityType: 'LeaveOpeningBalance',
    entityId: after?.id ?? before?.id,
    description: after
      ? `${before ? 'Changed' : 'Recorded'} the ${typeName} opening carry-forward into ${year} for ${dmyName(employee)}: `
        + `${before ? `${before.days} → ` : ''}${after.days} day(s)${bulk ? ' (bulk upload)' : ''}.`
      : `Cleared the ${typeName} opening carry-forward into ${year} for ${dmyName(employee)} (was ${before.days} day(s)); it reads as not recorded.`,
    // A balance change, not a form edit.
    severity: 'warning',
    changes: audit.diff(before ?? {}, after ?? {}, ['days', 'note', 'year', 'leaveType']),
  });
}

export const setOpeningBalance = asyncHandler(async (req, res) => {
  const scope = await resolveDataScope(req, 'leave');
  await assertInScope(scope, req.body.employeeId, 'leave balance');
  assertNotSelf(req, req.body.employeeId);
  const result = await service.setOpeningBalance({ ...req.body, actor: req.user });
  await auditOpening(req, result);
  return sendSuccess(res, {
    message: `Opening carry-forward recorded: ${result.after.days} day(s) of ${result.rule.name} into ${result.after.year}.`,
    data: result.after,
  });
});

export const bulkSetOpeningBalances = asyncHandler(async (req, res) => {
  const scope = await resolveDataScope(req, 'leave');
  const results = await service.bulkSetOpeningBalances({
    year: req.body.year,
    rows: req.body.rows,
    actor: req.user,
    inScope: async (employeeId) => {
      await assertInScope(scope, employeeId, 'leave balance');
      assertNotSelf(req, employeeId);
    },
  });
  for (const result of results) await auditOpening(req, result, { bulk: true });
  return sendSuccess(res, {
    message: `${results.length} opening carry-forward balance(s) recorded.`,
    data: results.map((r) => r.after),
  });
});

export const clearOpeningBalance = asyncHandler(async (req, res) => {
  const existing = await service.getOpeningBalanceById(req.params.id);
  const scope = await resolveDataScope(req, 'leave');
  await assertInScope(scope, existing.employeeId, 'leave balance');
  assertNotSelf(req, existing.employeeId);
  const result = await service.clearOpeningBalance(req.params.id);
  await auditOpening(req, { before: result.before, after: null, rule: null, employee: result.employee });
  return sendSuccess(res, { message: 'Opening carry-forward cleared; it now reads as not recorded.', data: { id: req.params.id } });
});

export const calendar = asyncHandler(async (req, res) => {
  const scope = await resolveDataScope(req, 'leave');
  const data = await service.getCalendarEvents(req.query, scope);
  return sendSuccess(res, { message: 'Leave calendar retrieved.', data });
});

export const notifications = asyncHandler(async (req, res) => {
  if (!req.user.employeeId) return sendSuccess(res, { message: 'No notifications.', data: [] });
  const data = await service.listNotifications(req.user.employeeId);
  return sendSuccess(res, { message: 'Leave notifications retrieved.', data });
});

export const markNotificationRead = asyncHandler(async (req, res) => {
  const data = await service.markNotificationRead(req.params.id, req.user.employeeId);
  return sendSuccess(res, { message: 'Notification marked as read.', data });
});

export default {
  list, getById, create, decide, cancel, addComment, balances, calendar, notifications, markNotificationRead,
  openingBalances, setOpeningBalance, bulkSetOpeningBalances, clearOpeningBalance,
};
