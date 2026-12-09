import mongoose from 'mongoose';
import { Department } from '../../models/department.model.js';
import { Employee } from '../../models/employee.model.js';
import { Designation } from '../../models/designation.model.js';
import { Trainee, TraineeBatch } from '../../models/trainee.model.js';
import { User } from '../../models/user.model.js';
import { ApiError } from '../../utils/ApiError.js';
import {
  getPaginationParams, buildPaginationMeta, buildSort, buildSearchFilter, exactMatchRegex,
} from '../../utils/pagination.js';
import {
  DEPARTMENT_BUDGET_FIELDS, ANALYTICS_BUDGET_FIELDS, canSeeDepartmentBudget, withoutFields, budgetUtilisation,
} from './department.budget.js';

/**
 * `includeHeadEmail` is false for callers outside the employee directory
 * (e.g. Guest): the head's name and title are organisational structure, their
 * email address is contact data.
 *
 * `includeBudget` false drops the budget fields entirely (see department.budget.js).
 */
export function present(doc, { includeHeadEmail = true, includeBudget = true } = {}) {
  if (!doc) return null;
  const record = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  const head = record.head;

  const shaped = {
    ...record,
    id: String(record._id ?? record.id),
    headId: head ? String(head._id ?? head) : null,
    headName: head?.firstName ? `${head.firstName} ${head.lastName}` : 'Unassigned',
    headEmail: includeHeadEmail ? head?.email ?? '' : '',
    headHasPhoto: Boolean(head?.avatarKey),
    headTitle: head?.designation ?? '',
    employeeCount: record.employeeCount ?? 0,
    okrsCount: (record.okrs || []).length,
  };

  delete shaped._id;
  delete shaped.__v;
  delete shaped.head;
  if (!includeBudget) return withoutFields(shaped, DEPARTMENT_BUDGET_FIELDS);
  // An unset budget is reported as null, not omitted and not 0.
  shaped.annualBudget = record.annualBudget ?? null;
  shaped.spentBudget = record.spentBudget ?? null;
  return shaped;
}

/** `budgetAccess` absent means an internal caller: budgets included. */
const budgetVisible = (budgetAccess, doc) => !budgetAccess || canSeeDepartmentBudget(budgetAccess, doc);

const HEAD_FIELDS = 'firstName lastName email avatarKey designation';

export async function list(query = {}, { includeHeadEmail = true, budgetAccess = null } = {}) {
  const { page, limit, skip } = getPaginationParams(query, { defaultLimit: 100 });

  const filter = {};
  if (query.status && query.status !== 'All') filter.status = query.status;
  const search = buildSearchFilter(query.search, ['name', 'code', 'description', 'location']);
  const finalFilter = search ? { $and: [filter, search] } : filter;

  const sort = buildSort(query, ['name', 'code', 'employeeCount', 'annualBudget', 'createdAt'], { name: 1 });

  const [docs, totalItems] = await Promise.all([
    Department.find(finalFilter).populate('head', HEAD_FIELDS).sort(sort).skip(skip).limit(limit).lean(),
    Department.countDocuments(finalFilter),
  ]);

  return {
    data: docs.map((doc) => present(doc, { includeHeadEmail, includeBudget: budgetVisible(budgetAccess, doc) })),
    meta: buildPaginationMeta({ page, limit, totalItems }) };
}

export async function getById(id, { includeHeadEmail = true, budgetAccess = null } = {}) {
  const doc = await Department.findById(id).populate('head', HEAD_FIELDS).lean();
  if (!doc) throw ApiError.notFound(`No department exists with id "${id}".`);
  return present(doc, { includeHeadEmail, includeBudget: budgetVisible(budgetAccess, doc) });
}

export async function create(payload) {
  const nameTaken = await Department.findOne({ name: exactMatchRegex(payload.name) });
  if (nameTaken) throw ApiError.conflict(`A department named "${payload.name}" already exists.`);

  const codeTaken = await Department.findOne({ code: payload.code });
  if (codeTaken) throw ApiError.conflict(`Department code "${payload.code}" is already in use.`);

  if (payload.headId) {
    const head = await Employee.findById(payload.headId);
    if (!head) throw ApiError.badRequest('The selected department head does not exist.');
  }

  // No budget supplied means "not set", never a stored 0.
  const { headId, annualBudget = null, spentBudget = null, ...rest } = payload;

  const created = await Department.create({
    ...rest,
    annualBudget,
    spentBudget,
    head: headId || null,
    employeeCount: 0,
    // No invented allocation. A department whose budget has not been broken
    // down reports an empty breakdown, and the chart shows its empty state —
    // previously a 70/20/10 split was fabricated and displayed as if it were a
    // real finance decision.
    budgetBreakdown: payload.budgetBreakdown ?? [],
  });

  return getById(created._id);
}

export async function update(id, payload) {
  const existing = await Department.findById(id);
  if (!existing) throw ApiError.notFound(`No department exists with id "${id}".`);

  if (payload.name && payload.name.toLowerCase() !== existing.name.toLowerCase()) {
    const taken = await Department.findOne({ name: exactMatchRegex(payload.name), _id: { $ne: id } });
    if (taken) throw ApiError.conflict(`A department named "${payload.name}" already exists.`);
  }

  if (payload.code && payload.code !== existing.code) {
    const taken = await Department.findOne({ code: payload.code, _id: { $ne: id } });
    if (taken) throw ApiError.conflict(`Department code "${payload.code}" is already in use.`);
  }

  if (payload.headId) {
    const head = await Employee.findById(payload.headId);
    if (!head) throw ApiError.badRequest('The selected department head does not exist.');
    if (String(head.department) !== String(id)) {
      throw ApiError.badRequest('The department head must be a member of the department they lead.');
    }
  }

  const { headId, ...rest } = payload;
  const previousName = existing.name;
  Object.assign(existing, rest);
  if (headId !== undefined) existing.head = headId || null;

  // User accounts carry the department NAME; a rename must carry through.
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await existing.save({ session });
      if (existing.name !== previousName) {
        await User.updateMany({ department: previousName }, { $set: { department: existing.name } }, { session });
      }
    });
  } finally {
    await session.endSession();
  }

  return getById(id);
}

/**
 * Deleting a department must never orphan its employees.
 *
 * If the department still has members, the caller must nominate a destination
 * department; every employee and designation is moved there inside a
 * transaction before the department row is removed.
 */
export async function remove(id, { transferToDepartmentId } = {}) {
  const department = await Department.findById(id);
  if (!department) throw ApiError.notFound(`No department exists with id "${id}".`);

  const memberCount = await Employee.countDocuments({ department: id });

  if (memberCount > 0 && !transferToDepartmentId) {
    throw ApiError.badRequest(
      `"${department.name}" still has ${memberCount} employee(s). Nominate a destination department via transferToDepartmentId so those employees are reassigned rather than orphaned.`
    );
  }

  let target = null;
  if (transferToDepartmentId) {
    if (String(transferToDepartmentId) === String(id)) {
      throw ApiError.badRequest('A department cannot be transferred into itself.');
    }
    target = await Department.findById(transferToDepartmentId);
    if (!target) throw ApiError.badRequest('The destination department does not exist.');
  }

  const session = await mongoose.startSession();
  let reassignedCount = 0;

  try {
    await session.withTransaction(async () => {
      if (target) {
        const result = await Employee.updateMany(
          { department: id },
          { $set: { department: target._id } },
          { session }
        );
        reassignedCount = result.modifiedCount;
        await Designation.updateMany({ department: id }, { $set: { department: target._id } }, { session });
      }
      // Trainees and batches follow the employees, or are left unassigned.
      const nextDepartment = target ? target._id : null;
      await Trainee.updateMany({ department: id }, { $set: { department: nextDepartment } }, { session });
      await TraineeBatch.updateMany({ department: id }, { $set: { department: nextDepartment } }, { session });
      await User.updateMany(
        { department: department.name },
        { $set: { department: target ? target.name : '' } },
        { session }
      );
      await Department.deleteOne({ _id: id }, { session });
    });
  } finally {
    await session.endSession();
  }

  if (target) {
    const count = await Employee.countDocuments({ department: target._id, status: { $ne: 'Separated' } });
    await Department.updateOne({ _id: target._id }, { $set: { employeeCount: count } });
  }

  return { id: String(id), reassignedCount, transferredTo: target ? target.name : null };
}

/**
 * `fullRoster` false trims each row to directory fields (no location or join
 * date) — see employee.service DIRECTORY_FIELDS.
 */
export async function getEmployees(departmentId, query = {}, { fullRoster = true } = {}) {
  const { page, limit, skip } = getPaginationParams(query, { defaultLimit: 50 });
  const filter = { department: departmentId };
  /*
   * Separated records are excluded unless a status is asked for explicitly.
   *
   * The roster is presented as a department's current staff and its count is
   * read as headcount, so returning leavers made the total disagree with
   * `employeeCount` (which uses this same `$ne: 'Separated'` rule) and showed
   * ex-employees among current ones. `?status=All` still returns everyone.
   */
  if (query.status && query.status !== 'All') {
    filter.status = query.status;
  } else if (query.status !== 'All') {
    filter.status = { $ne: 'Separated' };
  }

  const [docs, totalItems] = await Promise.all([
    Employee.find(filter).populate('department', 'name code').sort({ firstName: 1 }).skip(skip).limit(limit).lean(),
    Employee.countDocuments(filter),
  ]);

  return {
    data: docs.map((doc) => ({
      id: String(doc._id),
      employeeCode: doc.employeeCode,
      fullName: `${doc.firstName} ${doc.lastName}`,
      email: doc.email,
      hasPhoto: Boolean(doc.avatarKey),
      designation: doc.designation,
      status: doc.status,
      // Compensation is never included here.
      ...(fullRoster ? { location: doc.location ?? '', joinDate: doc.joinDate } : {}),
      departmentName: doc.department?.name ?? '',
    })),
    meta: buildPaginationMeta({ page, limit, totalItems }),
  };
}

/**
 * Department analytics, aggregated in the database rather than pulled into
 * memory — this stays fast as headcount grows.
 */
export async function getAnalytics(departmentId, { includeSalary = true, includeHeadEmail = true, budgetAccess = null } = {}) {
  const department = await Department.findById(departmentId).populate('head', HEAD_FIELDS).lean();
  if (!department) throw ApiError.notFound(`No department exists with id "${departmentId}".`);

  const objectId = new mongoose.Types.ObjectId(String(departmentId));

  const [totals] = await Employee.aggregate([
    { $match: { department: objectId, status: { $ne: 'Separated' } } },
    {
      $group: {
        _id: null,
        employeeCount: { $sum: 1 },
        totalSalary: { $sum: '$baseSalary' },
        avgSalary: { $avg: '$baseSalary' },
        avgPerformance: { $avg: '$performanceScore' },
        avgOkrProgress: { $avg: '$okrProgress' },
      },
    },
  ]);

  const headcountByDesignation = await Employee.aggregate([
    { $match: { department: objectId, status: { $ne: 'Separated' } } },
    { $group: { _id: '$designation', count: { $sum: 1 } } },
    { $project: { _id: 0, designation: '$_id', count: 1 } },
    { $sort: { count: -1 } },
  ]);

  const performanceDistribution = await Employee.aggregate([
    { $match: { department: objectId, status: { $ne: 'Separated' }, performanceScore: { $gt: 0 } } },
    {
      $bucket: {
        groupBy: '$performanceScore',
        boundaries: [0, 2, 3, 4, 4.5, 5.01],
        default: 'Unrated',
        output: { count: { $sum: 1 } },
      },
    },
  ]);

  const bucketLabels = { 0: '0.0 – 1.9', 2: '2.0 – 2.9', 3: '3.0 – 3.9', 4: '4.0 – 4.4', 4.5: '4.5 – 5.0' };

  const includeBudget = budgetVisible(budgetAccess, department);
  const totalBudget = department.annualBudget ?? null;
  const totalSpent = department.spentBudget ?? null;

  const analytics = {
    departmentId: String(department._id),
    departmentName: department.name,
    department: present(department, { includeHeadEmail, includeBudget }),
    employeeCount: totals?.employeeCount ?? 0,
    // Salary aggregates only for compensation viewers: in a small department
    // an average IS somebody's salary.
    ...(includeSalary
      ? { totalSalary: Math.round(totals?.totalSalary ?? 0), avgSalary: Math.round(totals?.avgSalary ?? 0) }
      : {}),
    avgPerformanceRating: Math.round((totals?.avgPerformance ?? 0) * 100) / 100,
    kpiProgress: department.kpiProgress ?? Math.round(totals?.avgOkrProgress ?? 0),
    totalBudget,
    totalSpent,
    budgetUtilizationPct: budgetUtilisation(totalBudget, totalSpent),
    budgetByCategory: department.budgetBreakdown ?? [],
    headcountByDesignation,
    monthlyHeadcountHistory: department.monthlyHeadcountHistory ?? [],
    monthlyBudgetHistory: department.monthlyBudgetHistory ?? [],
    performanceDistribution: performanceDistribution.map((bucket) => ({
      ratingRange: bucketLabels[bucket._id] ?? String(bucket._id),
      count: bucket.count,
    })),
    projectsCount: department.activeProjectsCount ?? 0,
    okrCompletionRate: department.kpiProgress ?? 0,
  };
  return includeBudget ? analytics : withoutFields(analytics, ANALYTICS_BUDGET_FIELDS);
}

export default { list, getById, create, update, remove, getEmployees, getAnalytics, present };
