import * as service from './performance.service.js';
import * as audit from '../audit/audit.service.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess, sendCreated, sendPaginated } from '../../utils/ApiResponse.js';
import { userHasPermission } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS } from '../../config/permissions.js';
import { Employee } from '../../models/employee.model.js';
import { ApiError } from '../../utils/ApiError.js';

async function callerDepartment(req) {
  if (!req.user.employeeId) return null;
  const self = await Employee.findById(req.user.employeeId).select('department').lean();
  return self?.department ? String(self.department) : null;
}

async function resolveScope(req) {
  if (await userHasPermission(req.user, PERMISSIONS.PERFORMANCE_VIEW)) return {};

  if (await userHasPermission(req.user, PERMISSIONS.PERFORMANCE_MANAGE_DEPT)) {
    // No linked employee means no department: nothing, never everything.
    if (!req.user.employeeId) return { restrictToDepartment: null };
    return { restrictToDepartment: await callerDepartment(req) };
  }

  if (!req.user.employeeId) {
    throw ApiError.forbidden('Your account is not linked to an employee record, so no appraisals are visible.');
  }
  return { restrictToEmployee: req.user.employeeId };
}

/** Whether a read scope from resolveScope() covers this employee. */
async function scopeCovers(scope, employeeId) {
  if (scope.restrictToEmployee) return String(scope.restrictToEmployee) === String(employeeId);
  if ('restrictToDepartment' in scope) {
    if (!scope.restrictToDepartment) return false;
    const target = await Employee.findById(employeeId).select('department').lean();
    return Boolean(target?.department) && String(target.department) === String(scope.restrictToDepartment);
  }
  return true;
}

/*
 * Who an actor may write appraisal records for: performance.manage reaches
 * everyone, performance.manage_dept the members of the actor's own department,
 * anyone else only themselves (where `allowSelf`). Throws 403 saying why.
 */
async function assertCanWriteFor(req, employeeId, { allowSelf, what }) {
  const own = Boolean(req.user.employeeId) && String(employeeId) === String(req.user.employeeId);
  if (own) {
    if (allowSelf) return;
    throw ApiError.forbidden(`You cannot ${what} for yourself.`);
  }
  if (await userHasPermission(req.user, PERMISSIONS.PERFORMANCE_MANAGE)) return;
  if (await userHasPermission(req.user, PERMISSIONS.PERFORMANCE_MANAGE_DEPT)) {
    const department = await callerDepartment(req);
    const target = await Employee.findById(employeeId).select('department').lean();
    if (department && target?.department && String(target.department) === department) return;
    throw ApiError.forbidden(`You can only ${what} for members of your own department.`);
  }
  throw ApiError.forbidden(`You can only ${what} for yourself.`);
}

export const listReviews = asyncHandler(async (req, res) => {
  let scope = await resolveScope(req);
  if (req.query.scope === 'own' && req.user.employeeId) scope = { restrictToEmployee: req.user.employeeId };
  const { data, meta } = await service.listReviews(req.query, scope);
  return sendPaginated(res, { data, meta, message: 'Performance reviews retrieved.' });
});

export const getReview = asyncHandler(async (req, res) => {
  const review = await service.getReview(req.params.id);
  // Same reach as the list: a team lead opens their department's reviews, an employee their own.
  if (!(await scopeCovers(await resolveScope(req), review.employeeId))) {
    throw ApiError.forbidden('You may only view performance reviews within your reach.');
  }
  return sendSuccess(res, { message: 'Performance review retrieved.', data: review });
});

export const createReview = asyncHandler(async (req, res) => {
  await assertCanWriteFor(req, req.body.employeeId, { allowSelf: false, what: 'write a performance review' });
  const review = await service.createReview(req.body, req.user);
  await audit.record(req, {
    action: 'performance.review_create', module: 'Performance',
    entityType: 'PerformanceReview', entityId: review.id,
    description: `Created a "${review.cycleName}" review for ${review.employeeName}.`,
  });
  return sendCreated(res, review, 'Performance review created successfully.');
});

export const updateReview = asyncHandler(async (req, res) => {
  // Read through the same presenter the update returns, so `before` and `after`
  // are in one namespace. Diffing a raw document against a DTO is how the
  // employee diff silently lost department transfers.
  const before = await service.getReview(req.params.id);
  await assertCanWriteFor(req, before.employeeId, { allowSelf: false, what: 'edit a performance review' });
  const review = await service.updateReview(req.params.id, req.body);

  const changes = audit.diff(before, review, Object.keys(req.body));

  await audit.record(req, {
    action: 'performance.review_update', module: 'Performance',
    entityType: 'PerformanceReview', entityId: review.id,
    description: `Updated the "${review.cycleName}" review for ${review.employeeName}.`,
    // A rating or status change decides promotions and increments, so it is
    // raised above an ordinary edit.
    severity: changes && (changes.overallRating || changes.status) ? 'warning' : 'info',
    changes,
  });
  return sendSuccess(res, { message: 'Performance review updated.', data: review });
});

export const submitSelfReview = asyncHandler(async (req, res) => {
  if (!req.user.employeeId) throw ApiError.badRequest('Your account is not linked to an employee record.');

  const before = await service.getReview(req.params.id);
  const review = await service.submitSelfReview(req.params.id, req.body, req.user.employeeId);

  /*
   * This had no audit row at all. A self-review is the one write to an
   * appraisal made by its own subject, so "who wrote this assessment" is the
   * question the trail most needs to answer for it — and it was the one write
   * that left no trace.
   */
  await audit.record(req, {
    action: 'performance.self_review_submit', module: 'Performance',
    entityType: 'PerformanceReview', entityId: review.id,
    description: `Submitted a self-review for the "${review.cycleName}" cycle.`,
    changes: audit.diff(before, review, Object.keys(req.body)),
  });

  return sendSuccess(res, { message: 'Self-review submitted successfully.', data: review });
});

export const deleteReview = asyncHandler(async (req, res) => {
  /*
   * Read first, and name the subject in the row.
   *
   * The description was 'A performance review was deleted.' — accurate and
   * useless. A delete is the one action where the record itself is gone, so the
   * audit row is the only surviving evidence of what existed; an entity id
   * pointing at a document nobody can fetch answers nothing.
   */
  const before = await service.getReview(req.params.id);
  const result = await service.deleteReview(req.params.id);

  await audit.record(req, {
    action: 'performance.review_delete', module: 'Performance',
    entityType: 'PerformanceReview', entityId: req.params.id,
    description: `Deleted the "${before.cycleName}" review for ${before.employeeName}`
      + `${before.overallRating ? ` (rating ${before.overallRating})` : ''}.`,
    severity: 'warning',
  });
  return sendSuccess(res, { message: 'Performance review deleted.', data: result });
});

// -------- Goals

export const listGoals = asyncHandler(async (req, res) => {
  let scope = await resolveScope(req);
  if (req.query.scope === 'own' && req.user.employeeId) scope = { restrictToEmployee: req.user.employeeId };
  const { data, meta } = await service.listGoals(req.query, scope);
  return sendPaginated(res, { data, meta, message: 'Performance goals retrieved.' });
});

export const createGoal = asyncHandler(async (req, res) => {
  // An owner out of reach is refused, not silently swapped for the caller.
  const employeeId = req.body.employeeId || req.user.employeeId;
  if (!employeeId) throw ApiError.badRequest('Your account is not linked to an employee record.');
  await assertCanWriteFor(req, employeeId, { allowSelf: true, what: 'set goals' });

  const goal = await service.createGoal({ ...req.body, employeeId }, req.user.name);

  await audit.record(req, {
    action: 'performance.goal_create', module: 'Performance',
    entityType: 'PerformanceGoal', entityId: goal.id,
    description: `Created the goal "${goal.title}" for ${goal.employeeName}.`,
  });

  return sendCreated(res, goal, 'Goal created successfully.');
});

export const updateGoal = asyncHandler(async (req, res) => {
  const before = await service.getGoal(req.params.id);
  await assertCanWriteFor(req, before.employeeId, { allowSelf: true, what: 'update goals' });
  const goal = await service.updateGoal(req.params.id, req.body);

  /*
   * `status` is included even when the request did not send it: the service
   * derives it from `progress` (>= 100 completes the goal), and the derived
   * transition is the part that reaches the OKR rollup on the employee record.
   * A field list of only the submitted keys would record the progress number
   * and miss the completion it caused.
   */
  await audit.record(req, {
    action: 'performance.goal_update', module: 'Performance',
    entityType: 'PerformanceGoal', entityId: goal.id,
    description: `Updated the goal "${goal.title}" for ${goal.employeeName}.`,
    changes: audit.diff(before, goal, [...Object.keys(req.body), 'status', 'progress']),
  });

  return sendSuccess(res, { message: 'Goal updated successfully.', data: goal });
});

export const deleteGoal = asyncHandler(async (req, res) => {
  const before = await service.getGoal(req.params.id);
  await assertCanWriteFor(req, before.employeeId, { allowSelf: true, what: 'delete goals' });
  const result = await service.deleteGoal(req.params.id);

  await audit.record(req, {
    action: 'performance.goal_delete', module: 'Performance',
    entityType: 'PerformanceGoal', entityId: req.params.id,
    description: `Deleted the goal "${before.title}" for ${before.employeeName}`
      + `${before.progress ? ` (${before.progress}% complete)` : ''}.`,
    severity: 'warning',
  });

  return sendSuccess(res, { message: 'Goal deleted successfully.', data: result });
});

// -------- Feedback

export const listFeedback = asyncHandler(async (req, res) => {
  const scope = await resolveScope(req);
  const data = await service.listFeedback(req.query, scope);
  return sendSuccess(res, { message: 'Continuous feedback retrieved.', data });
});

export const createFeedback = asyncHandler(async (req, res) => {
  const feedback = await service.createFeedback(req.body, req.user);

  /*
   * The feedback TEXT is deliberately not in the row. It is an opinion about a
   * named person written by another named person, and copying it into a
   * collection read by a wider audience than the feedback module — and
   * exportable to CSV — changes who can read it. That the feedback exists, by
   * whom, about whom, is the audit fact.
   */
  await audit.record(req, {
    action: 'performance.feedback_create', module: 'Performance',
    entityType: 'ContinuousFeedback', entityId: feedback.id,
    description: `Recorded ${feedback.type || 'continuous'} feedback about ${feedback.employeeName}.`,
  });

  return sendCreated(res, feedback, 'Feedback recorded successfully.');
});

export const deleteFeedback = asyncHandler(async (req, res) => {
  const before = await service.getFeedback(req.params.id);
  const result = await service.deleteFeedback(req.params.id, req.user);

  await audit.record(req, {
    action: 'performance.feedback_delete', module: 'Performance',
    entityType: 'ContinuousFeedback', entityId: req.params.id,
    // Super Admin may delete feedback it did not author, so who removed it
    // matters more here than on most deletes. The actor is on the row.
    description: `Removed ${before.type || 'continuous'} feedback about ${before.employeeName}`
      + `${before.authorName ? `, authored by ${before.authorName}` : ''}.`,
    severity: 'warning',
  });

  return sendSuccess(res, { message: 'Feedback removed.', data: result });
});

// -------- Promotions

export const listPromotions = asyncHandler(async (req, res) => {
  // performance.manage reads every record; otherwise the same reach as reviews (manage_dept: own department).
  const scope = (await userHasPermission(req.user, PERMISSIONS.PERFORMANCE_MANAGE)) ? {} : await resolveScope(req);
  const data = await service.listPromotions(req.query, {
    includeSalary: await userHasPermission(req.user, PERMISSIONS.EMPLOYEES_VIEW_SALARY),
    scope,
  });
  return sendSuccess(res, { message: 'Promotion records retrieved.', data });
});

export const createPromotion = asyncHandler(async (req, res) => {
  const promotion = await service.createPromotion(req.body, req.user.name);
  await audit.record(req, {
    action: 'performance.promotion', module: 'Performance',
    entityType: 'PromotionRecord', entityId: promotion.id,
    description: `${promotion.employeeName} promoted from ${promotion.previousDesignation} to ${promotion.newDesignation}.`,
    severity: 'warning',
  });
  return sendCreated(res, promotion, 'Promotion recorded successfully.');
});

// -------- Cycles

export const listCycles = asyncHandler(async (req, res) => {
  const data = await service.listCycles();
  return sendSuccess(res, { message: 'Appraisal cycles retrieved.', data });
});

export const createCycle = asyncHandler(async (req, res) => {
  const cycle = await service.createCycle(req.body, req.user.name);
  await audit.record(req, {
    action: 'performance.cycle_create', module: 'Performance',
    entityType: 'AppraisalCycle', entityId: cycle.id,
    description: `Created appraisal cycle "${cycle.name}".`,
  });
  return sendCreated(res, cycle, 'Appraisal cycle created successfully.');
});

export const updateCycle = asyncHandler(async (req, res) => {
  const before = await service.getCycle(req.params.id);
  const cycle = await service.updateCycle(req.params.id, req.body);

  await audit.record(req, {
    action: 'performance.cycle_update', module: 'Performance',
    entityType: 'AppraisalCycle', entityId: cycle.id,
    description: `Updated the "${cycle.name}" appraisal cycle.`,
    // A cycle's dates and status gate whether reviews can be written at all,
    // for everyone in it.
    severity: 'warning',
    changes: audit.diff(before, cycle, Object.keys(req.body)),
  });

  return sendSuccess(res, { message: 'Appraisal cycle updated.', data: cycle });
});

export const deleteCycle = asyncHandler(async (req, res) => {
  const before = await service.getCycle(req.params.id);
  const result = await service.deleteCycle(req.params.id);

  await audit.record(req, {
    action: 'performance.cycle_delete', module: 'Performance',
    entityType: 'AppraisalCycle', entityId: req.params.id,
    // Only deletable with no reviews attached, which the service enforces.
    description: `Deleted the "${before.name}" appraisal cycle, which had no reviews attached.`,
    severity: 'warning',
  });

  return sendSuccess(res, { message: 'Appraisal cycle deleted.', data: result });
});

export const analytics = asyncHandler(async (req, res) => {
  const data = await service.getAnalytics(await resolveScope(req));
  return sendSuccess(res, { message: 'Performance analytics computed.', data });
});

export default {
  listReviews, getReview, createReview, updateReview, submitSelfReview, deleteReview,
  listGoals, createGoal, updateGoal, deleteGoal,
  listFeedback, createFeedback, deleteFeedback,
  listPromotions, createPromotion, listCycles, createCycle, updateCycle, deleteCycle, analytics,
};
