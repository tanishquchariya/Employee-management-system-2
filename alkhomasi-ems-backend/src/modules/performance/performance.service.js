import mongoose from 'mongoose';
import { PerformanceReview, PerformanceGoal, ContinuousFeedback, PromotionRecord, AppraisalCycle } from '../../models/performance.model.js';
import { Employee } from '../../models/employee.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { getPaginationParams, buildPaginationMeta } from '../../utils/pagination.js';
import { todayKey } from '../../utils/dates.js';

const EMPLOYEE_FIELDS = 'firstName lastName employeeCode avatarKey designation department';

function present(doc) {
  if (!doc) return null;
  const record = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  const employee = record.employee;

  const shaped = {
    ...record,
    id: String(record._id ?? record.id),
    employeeId: employee ? String(employee._id ?? employee) : null,
    employeeName: employee?.firstName ? `${employee.firstName} ${employee.lastName}` : '',
    employeeCode: employee?.employeeCode ?? '',
    hasPhoto: Boolean(employee?.avatarKey),
    designation: employee?.designation ?? '',
    departmentName: employee?.department?.name ?? '',
  };
  delete shaped._id;
  delete shaped.__v;
  delete shaped.employee;
  return shaped;
}

const populateEmployee = { path: 'employee', select: EMPLOYEE_FIELDS, populate: { path: 'department', select: 'name' } };

async function buildEmployeeFilter(query, scope) {
  const filter = {};
  if (query.employeeId) filter.employee = query.employeeId;
  if (scope?.restrictToEmployee) filter.employee = scope.restrictToEmployee;

  // A department-scoped caller with no department sees nothing, not everything.
  if (scope && 'restrictToDepartment' in scope && !scope.restrictToDepartment) {
    filter.employee = { $in: [] };
    return filter;
  }
  // Another department is refused, not silently swapped for the caller's own.
  if (scope?.restrictToDepartment && query.departmentId && String(query.departmentId) !== String(scope.restrictToDepartment)) {
    throw ApiError.forbidden('You may only view appraisal records for your own department.');
  }
  const departmentId = scope?.restrictToDepartment || query.departmentId;
  if (departmentId) {
    const members = await Employee.find({ department: departmentId }).select('_id').lean();
    let ids = members.map((m) => m._id);
    // An employee filter narrows within the department; it never widens past it.
    const single = scope?.restrictToEmployee || query.employeeId;
    if (single) ids = ids.filter((id) => String(id) === String(single));
    filter.employee = { $in: ids };
  }
  return filter;
}

// ------------------------------------------------------------- Reviews

export async function listReviews(query = {}, scope = {}) {
  const { page, limit, skip } = getPaginationParams(query, { defaultLimit: 50 });
  const filter = await buildEmployeeFilter(query, scope);
  if (query.cycleName) filter.cycleName = query.cycleName;
  if (query.status) filter.status = query.status;

  const [docs, totalItems] = await Promise.all([
    PerformanceReview.find(filter).populate(populateEmployee).sort({ reviewDate: -1 }).skip(skip).limit(limit).lean(),
    PerformanceReview.countDocuments(filter),
  ]);

  return { data: docs.map(present), meta: buildPaginationMeta({ page, limit, totalItems }) };
}

export async function getReview(id) {
  const doc = await PerformanceReview.findById(id).populate(populateEmployee).lean();
  if (!doc) throw ApiError.notFound('That performance review could not be found.');
  return present(doc);
}

/**
 * Creates a review. The overall rating is derived from weighted KPI scores when
 * KPIs are supplied, so the headline number always reconciles with its detail.
 */
/** A recorded cycle that is Closed or Archived takes no new or edited reviews. */
async function assertCycleOpen(cycleName) {
  if (!cycleName) return;
  const cycle = await AppraisalCycle.findOne({ name: cycleName }).select('status').lean();
  if (cycle && ['Closed', 'Archived'].includes(cycle.status)) {
    throw ApiError.conflict(`The "${cycleName}" appraisal cycle is ${cycle.status.toLowerCase()}; its reviews can no longer be written or changed.`);
  }
}

export async function createReview(payload, reviewer) {
  const employee = await Employee.findById(payload.employeeId);
  if (!employee) throw ApiError.notFound('That employee could not be found.');
  await assertCycleOpen(payload.cycleName);

  const duplicate = await PerformanceReview.findOne({ employee: payload.employeeId, cycleName: payload.cycleName });
  if (duplicate) {
    throw ApiError.conflict(`A review for ${employee.firstName} ${employee.lastName} already exists for the "${payload.cycleName}" cycle.`);
  }

  const { employeeId, ...rest } = payload;
  const rating = computeWeightedRating(payload.kpis) ?? payload.rating ?? 0;

  const created = await PerformanceReview.create({
    ...rest,
    employee: employeeId,
    rating,
    reviewer: reviewer?.id ?? null,
    // The author is the signed-in reviewer; a payload cannot name someone else.
    reviewerName: reviewer?.name || '',
    reviewerRole: reviewer?.role || '',
    reviewDate: payload.reviewDate || todayKey(),
  });

  if (rating > 0) await Employee.updateOne({ _id: employeeId }, { $set: { performanceScore: rating } });
  return getReview(created._id);
}

/** Weighted average of KPI scores; null when weightages are absent. */
function computeWeightedRating(kpis) {
  if (!kpis?.length) return null;
  const totalWeight = kpis.reduce((sum, kpi) => sum + (kpi.weightage || 0), 0);
  if (!totalWeight) return null;
  const weighted = kpis.reduce((sum, kpi) => sum + (kpi.score || 0) * (kpi.weightage || 0), 0);
  return Math.round((weighted / totalWeight) * 100) / 100;
}

export async function updateReview(id, payload) {
  const review = await PerformanceReview.findById(id);
  if (!review) throw ApiError.notFound('That performance review could not be found.');
  /*
   * Decided by the STORED status. Checking the payload let any edit through
   * as long as it also sent `status: 'Completed'`.
   */
  if (review.status === 'Completed') {
    throw ApiError.conflict('A completed review is part of the permanent appraisal record and cannot be edited. Create a new review cycle instead.');
  }
  await assertCycleOpen(review.cycleName);
  if (payload.cycleName && payload.cycleName !== review.cycleName) {
    await assertCycleOpen(payload.cycleName);
    const clash = await PerformanceReview.exists({ employee: review.employee, cycleName: payload.cycleName, _id: { $ne: review._id } });
    if (clash) throw ApiError.conflict(`This employee already has a review in the "${payload.cycleName}" cycle.`);
  }

  Object.assign(review, payload);
  const rating = computeWeightedRating(payload.kpis ?? review.kpis);
  if (rating !== null) review.rating = rating;
  await review.save();

  if (review.rating > 0) await Employee.updateOne({ _id: review.employee }, { $set: { performanceScore: review.rating } });
  return getReview(id);
}

export async function submitSelfReview(id, payload, actorEmployeeId) {
  const review = await PerformanceReview.findById(id);
  if (!review) throw ApiError.notFound('That performance review could not be found.');
  if (String(review.employee) !== String(actorEmployeeId)) {
    throw ApiError.forbidden('You may only submit a self-review for your own appraisal.');
  }
  if (review.selfReview?.status === 'Submitted') {
    throw ApiError.conflict('Your self-review has already been submitted and can no longer be edited.');
  }
  if (review.status === 'Completed') {
    throw ApiError.conflict('This review is completed and part of the permanent record; a self-review can no longer be added.');
  }
  await assertCycleOpen(review.cycleName);

  review.selfReview = { ...payload, submittedAt: new Date().toISOString() };
  if (payload.status === 'Submitted' && review.status === 'Self Review Pending') {
    review.status = 'Pending Review';
  }
  await review.save();
  return getReview(id);
}

export async function deleteReview(id) {
  const review = await PerformanceReview.findById(id);
  if (!review) throw ApiError.notFound('That performance review could not be found.');
  if (review.status === 'Completed') {
    throw ApiError.conflict('Completed reviews are part of the permanent appraisal record and cannot be deleted.');
  }
  await PerformanceReview.deleteOne({ _id: id });
  return { id: String(id) };
}

// --------------------------------------------------------------- Goals

export async function listGoals(query = {}, scope = {}) {
  const { page, limit, skip } = getPaginationParams(query, { defaultLimit: 100 });
  const filter = await buildEmployeeFilter(query, scope);
  if (query.status) filter.status = query.status;

  const [docs, totalItems] = await Promise.all([
    PerformanceGoal.find(filter).populate(populateEmployee).sort({ targetDate: 1 }).skip(skip).limit(limit).lean(),
    PerformanceGoal.countDocuments(filter),
  ]);

  return { data: docs.map(present), meta: buildPaginationMeta({ page, limit, totalItems }) };
}

export async function createGoal(payload, createdBy) {
  const employee = await Employee.findById(payload.employeeId);
  if (!employee) throw ApiError.notFound('That employee could not be found.');

  const { employeeId, ...rest } = payload;
  const created = await PerformanceGoal.create({
    ...rest,
    employee: employeeId,
    status: payload.status || (payload.progress > 0 ? 'In Progress' : 'Not Started'),
    createdBy: createdBy || '',
  });

  await refreshOkrProgress(employeeId);
  const populated = await PerformanceGoal.findById(created._id).populate(populateEmployee).lean();
  return present(populated);
}

/** Progress and status are kept consistent: 100% always means Completed. */
/*
 * Single-record reads, added so the controllers can take a before-snapshot for
 * the audit diff and name what a delete removed. All three go through the same
 * `present()` the write paths return, so before and after are in one namespace
 * — the mismatch that once cost the employee diff its department transfers.
 */

export async function getGoal(id) {
  const doc = await PerformanceGoal.findById(id).populate(populateEmployee).lean();
  if (!doc) throw ApiError.notFound('That goal could not be found.');
  return present(doc);
}

export async function getFeedback(id) {
  const doc = await ContinuousFeedback.findById(id).populate(populateEmployee).lean();
  if (!doc) throw ApiError.notFound('That feedback entry could not be found.');
  return present(doc);
}

export async function getCycle(id) {
  const doc = await AppraisalCycle.findById(id).lean();
  if (!doc) throw ApiError.notFound('That appraisal cycle could not be found.');
  return present(doc);
}

export async function updateGoal(id, payload) {
  const goal = await PerformanceGoal.findById(id);
  if (!goal) throw ApiError.notFound('That goal could not be found.');

  Object.assign(goal, payload);
  if (payload.progress !== undefined) {
    if (payload.progress >= 100) goal.status = 'Completed';
    // Below 100% a goal is no longer completed.
    else if (goal.status === 'Completed' && payload.status === undefined) goal.status = payload.progress > 0 ? 'In Progress' : 'Not Started';
    else if (payload.progress > 0 && goal.status === 'Not Started') goal.status = 'In Progress';
  }
  if (payload.status === 'Completed') goal.progress = 100;
  await goal.save();

  await refreshOkrProgress(goal.employee);
  const populated = await PerformanceGoal.findById(id).populate(populateEmployee).lean();
  return present(populated);
}

export async function deleteGoal(id) {
  const goal = await PerformanceGoal.findByIdAndDelete(id);
  if (!goal) throw ApiError.notFound('That goal could not be found.');
  await refreshOkrProgress(goal.employee);
  return { id: String(id) };
}

/** Rolls each employee's average goal progress up onto their profile. */
async function refreshOkrProgress(employeeId) {
  /*
   * Cast explicitly: aggregate() does not apply schema casting, so a string id
   * (as createGoal passes) matched nothing and reset progress to 0.
   */
  const id = employeeId instanceof mongoose.Types.ObjectId ? employeeId : new mongoose.Types.ObjectId(String(employeeId));
  const [result] = await PerformanceGoal.aggregate([
    { $match: { employee: id } },
    { $group: { _id: null, avgProgress: { $avg: '$progress' } } },
  ]);
  await Employee.updateOne({ _id: employeeId }, { $set: { okrProgress: Math.round(result?.avgProgress ?? 0) } });
}

// ------------------------------------------------------------ Feedback

export async function listFeedback(query = {}, scope = {}) {
  const filter = await buildEmployeeFilter(query, scope);
  const docs = await ContinuousFeedback.find(filter).populate(populateEmployee).sort({ createdAt: -1 }).limit(300).lean();
  return docs.map(present);
}

export async function createFeedback(payload, author) {
  const employee = await Employee.findById(payload.employeeId);
  if (!employee) throw ApiError.notFound('That employee could not be found.');
  if (String(payload.employeeId) === String(author.employeeId)) {
    throw ApiError.badRequest('You cannot record feedback about yourself. Use the self-review instead.');
  }

  const { employeeId, ...rest } = payload;
  const created = await ContinuousFeedback.create({
    ...rest,
    employee: employeeId,
    author: author.id,
    authorName: author.name,
    authorRole: author.role,
    date: todayKey(),
  });

  const populated = await ContinuousFeedback.findById(created._id).populate(populateEmployee).lean();
  return present(populated);
}

export async function deleteFeedback(id, actor) {
  const feedback = await ContinuousFeedback.findById(id);
  if (!feedback) throw ApiError.notFound('That feedback entry could not be found.');
  if (String(feedback.author) !== String(actor.id) && actor.role !== 'Super Admin') {
    throw ApiError.forbidden('You may only remove feedback that you authored.');
  }
  await ContinuousFeedback.deleteOne({ _id: id });
  return { id: String(id) };
}

// ----------------------------------------------------------- Promotions

export async function listPromotions(query = {}, { includeSalary = false, scope = {} } = {}) {
  const filter = await buildEmployeeFilter({ employeeId: query.employeeId, departmentId: query.departmentId }, scope);
  const docs = await PromotionRecord.find(filter).populate(populateEmployee).sort({ effectiveDate: -1 }).limit(200).lean();
  // The pay change is compensation data: only for employees.view_salary.
  return docs.map(present).map((record) => {
    if (!includeSalary) delete record.salaryImpact;
    return record;
  });
}

/** Recording a promotion also updates the employee's live designation. */
export async function createPromotion(payload, approvedBy) {
  const employee = await Employee.findById(payload.employeeId);
  if (!employee) throw ApiError.notFound('That employee could not be found.');
  if (employee.designation === payload.newDesignation) {
    throw ApiError.badRequest(`${employee.firstName} already holds the designation "${payload.newDesignation}".`);
  }

  const { employeeId, ...rest } = payload;
  const created = await PromotionRecord.create({
    ...rest,
    employee: employeeId,
    previousDesignation: employee.designation,
    approvedBy: approvedBy || '',
  });

  employee.designation = payload.newDesignation;
  employee.timeline.unshift({
    id: `tl-${Date.now()}`,
    title: 'Promotion',
    date: payload.effectiveDate,
    category: 'promotion',
    description: `Promoted from ${created.previousDesignation} to ${payload.newDesignation}.`,
    author: approvedBy || 'System',
  });
  await employee.save();

  const populated = await PromotionRecord.findById(created._id).populate(populateEmployee).lean();
  return present(populated);
}

// ------------------------------------------------------ Appraisal cycles

export async function listCycles() {
  const docs = await AppraisalCycle.find().sort({ startDate: -1 }).lean();
  if (!docs.length) return [];

  // One grouped query for every cycle, instead of two counts per cycle.
  const counts = await PerformanceReview.aggregate([
    { $match: { cycleName: { $in: docs.map((cycle) => cycle.name) } } },
    {
      $group: {
        _id: '$cycleName',
        participantCount: { $sum: 1 },
        completedCount: { $sum: { $cond: [{ $eq: ['$status', 'Completed'] }, 1, 0] } },
      },
    },
  ]);
  const byName = new Map(counts.map((row) => [row._id, row]));

  return docs.map((cycle) => ({
    ...present(cycle),
    participantCount: byName.get(cycle.name)?.participantCount ?? 0,
    completedCount: byName.get(cycle.name)?.completedCount ?? 0,
  }));
}

export async function createCycle(payload, createdBy) {
  const taken = await AppraisalCycle.findOne({ name: payload.name });
  if (taken) throw ApiError.conflict(`An appraisal cycle named "${payload.name}" already exists.`);
  const created = await AppraisalCycle.create({ ...payload, createdBy: createdBy || '' });
  return present(created);
}

export async function updateCycle(id, payload) {
  const existing = await AppraisalCycle.findById(id).lean();
  if (!existing) throw ApiError.notFound('That appraisal cycle could not be found.');

  const startDate = payload.startDate ?? existing.startDate;
  const endDate = payload.endDate ?? existing.endDate;
  if (endDate < startDate) {
    throw ApiError.unprocessable('Request validation failed.', [
      { field: 'endDate', message: 'The cycle end date cannot fall before its start date.' },
    ]);
  }
  // Reviews reference their cycle by name, so a rename would orphan them.
  if (payload.name && payload.name !== existing.name) {
    const attached = await PerformanceReview.countDocuments({ cycleName: existing.name });
    if (attached) throw ApiError.conflict(`"${existing.name}" has ${attached} review(s) attached and cannot be renamed.`);
    if (await AppraisalCycle.exists({ name: payload.name, _id: { $ne: id } })) {
      throw ApiError.conflict(`An appraisal cycle named "${payload.name}" already exists.`);
    }
  }

  const cycle = await AppraisalCycle.findByIdAndUpdate(id, { $set: payload }, { new: true, runValidators: true });
  return present(cycle);
}

export async function deleteCycle(id) {
  const cycle = await AppraisalCycle.findById(id);
  if (!cycle) throw ApiError.notFound('That appraisal cycle could not be found.');

  const reviewCount = await PerformanceReview.countDocuments({ cycleName: cycle.name });
  if (reviewCount > 0) {
    throw ApiError.conflict(
      `"${cycle.name}" has ${reviewCount} review(s) attached and cannot be deleted. Archive the cycle instead.`
    );
  }

  await AppraisalCycle.deleteOne({ _id: id });
  return { id: String(id) };
}

// ------------------------------------------------------------ Analytics

/* Rating 0 is the schema default for "not rated yet"; $avg skips the nulls. */
export const RATED_ONLY = { $cond: [{ $gt: ['$rating', 0] }, '$rating', null] };

export async function getAnalytics(scope = {}) {
  // aggregate() does not cast, so the scoped employee ids are cast here.
  const filter = await buildEmployeeFilter({}, scope);
  const toId = (id) => new mongoose.Types.ObjectId(String(id));
  const scoped = !filter.employee ? []
    : [{ $match: { employee: filter.employee.$in ? { $in: filter.employee.$in.map(toId) } : toId(filter.employee) } }];

  const [ratingTrends, departmentRatings, distribution] = await Promise.all([PerformanceReview.aggregate([
    ...scoped,
    { $group: { _id: '$cycleName', avgRating: { $avg: RATED_ONLY }, total: { $sum: 1 }, completed: { $sum: { $cond: [{ $eq: ['$status', 'Completed'] }, 1, 0] } } } },
    { $project: { _id: 0, cycle: '$_id', avgRating: { $round: ['$avgRating', 2] }, completionRate: { $round: [{ $multiply: [{ $divide: ['$completed', '$total'] }, 100] }, 1] } } },
    { $sort: { cycle: 1 } },
  ]), PerformanceReview.aggregate([
    ...scoped,
    // Per employee first, so the joins run once per person rather than per review.
    {
      $group: {
        _id: '$employee',
        ratedSum: { $sum: { $cond: [{ $gt: ['$rating', 0] }, '$rating', 0] } },
        rated: { $sum: { $cond: [{ $gt: ['$rating', 0] }, 1, 0] } },
        count: { $sum: 1 },
      },
    },
    { $lookup: { from: 'employees', localField: '_id', foreignField: '_id', as: 'employee', pipeline: [{ $project: { department: 1 } }] } },
    { $unwind: '$employee' },
    { $lookup: { from: 'departments', localField: 'employee.department', foreignField: '_id', as: 'department', pipeline: [{ $project: { name: 1 } }] } },
    { $unwind: { path: '$department', preserveNullAndEmptyArrays: true } },
    { $group: { _id: '$department.name', ratedSum: { $sum: '$ratedSum' }, rated: { $sum: '$rated' }, count: { $sum: '$count' } } },
    {
      $project: {
        _id: 0,
        department: { $ifNull: ['$_id', 'Unassigned'] },
        avgRating: { $cond: [{ $gt: ['$rated', 0] }, { $round: [{ $divide: ['$ratedSum', '$rated'] }, 2] }, null] },
        count: 1,
      },
    },
    { $sort: { avgRating: -1 } },
  ]), PerformanceReview.aggregate([
    ...scoped,
    { $match: { rating: { $gt: 0 } } },
    { $bucket: { groupBy: '$rating', boundaries: [0, 2, 3, 4, 4.5, 5.01], default: 'Unrated', output: { count: { $sum: 1 } } } },
  ])]);

  const total = distribution.reduce((sum, bucket) => sum + bucket.count, 0);
  const labels = { 0: 'Needs Improvement', 2: 'Developing', 3: 'Meets Expectations', 4: 'Exceeds Expectations', 4.5: 'Outstanding' };

  return {
    ratingTrends,
    departmentRatings,
    ratingDistribution: distribution.map((bucket) => ({
      ratingGroup: labels[bucket._id] ?? String(bucket._id),
      count: bucket.count,
      percentage: total ? Math.round((bucket.count / total) * 1000) / 10 : 0,
    })),
  };
}

export default {
  listReviews, getReview, createReview, updateReview, submitSelfReview, deleteReview,
  listGoals, createGoal, getGoal, updateGoal, deleteGoal,
  listFeedback, createFeedback, getFeedback, deleteFeedback,
  listPromotions, createPromotion,
  listCycles, createCycle, getCycle, updateCycle, deleteCycle,
  getAnalytics,
};
