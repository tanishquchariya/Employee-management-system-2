/**
 * Derived project allocation.
 *
 *   Allocated — an assignment covers today (IST) on a project that is Active
 *               and has not ended;
 *   Bench     — otherwise;
 *   null      — the employee is Separated (allocation does not apply).
 *
 * Recomputed after every assignment or project write, by the worker's daily
 * job, and lazily once per process per day on employee reads.
 */
import { Employee, SEPARATED } from '../../models/employee.model.js';
import { ProjectAssignment } from '../../models/projectAssignment.model.js';
import { Project } from '../../models/project.model.js';
import { todayKey } from '../../utils/dates.js';
import { logger } from '../../config/logger.js';

/** Backup marker for "no manual value was recorded". */
export const MIGRATION_NOT_SET = 'NotSet';

export const ALLOCATION_DERIVED_MESSAGE =
  'Project allocation is derived from project assignments and cannot be set directly. Assign the employee to a project (or end the assignment) instead.';

/** Whether an assignment counts today, given its project. */
export function coversDay(assignment, project, day) {
  if (!project || project.status !== 'Active') return false;
  const end = assignment.endDate ?? project.endDate ?? null;
  return assignment.startDate <= day && (!end || end >= day) && (!project.endDate || project.endDate >= day);
}

/** The allocation for one employee from their assignments (with projects resolved). */
export function deriveAllocation(employee, assignments, projectsById, day) {
  if (employee.status === SEPARATED) return null;
  return assignments.some((a) => coversDay(a, projectsById.get(String(a.project)), day)) ? 'Allocated' : 'Bench';
}

/**
 * Recomputes and stores allocation for the given employees (all when null).
 * Returns `{ scanned, changed: [{ id, employeeCode, from, to }] }`.
 */
export async function recomputeAllocation({ employeeIds = null, day = todayKey(), dryRun = false } = {}) {
  const filter = employeeIds ? { _id: { $in: employeeIds.map(String) } } : {};
  const employees = await Employee.find(filter).select('employeeCode status allocationStatus allocationComputedOn').lean();
  if (!employees.length) return { scanned: 0, changed: [] };

  const assignments = await ProjectAssignment.find(employeeIds ? { employee: { $in: employees.map((e) => e._id) } } : {})
    .select('project employee startDate endDate').lean();
  const projectIds = [...new Set(assignments.map((a) => String(a.project)))];
  const projects = projectIds.length
    ? await Project.find({ _id: { $in: projectIds } }).select('status endDate').lean()
    : [];
  const projectsById = new Map(projects.map((p) => [String(p._id), p]));
  const byEmployee = new Map();
  for (const a of assignments) {
    const key = String(a.employee);
    if (!byEmployee.has(key)) byEmployee.set(key, []);
    byEmployee.get(key).push(a);
  }

  const groups = { Allocated: [], Bench: [], none: [] };
  const changed = [];
  for (const e of employees) {
    const next = deriveAllocation(e, byEmployee.get(String(e._id)) ?? [], projectsById, day);
    const current = e.allocationStatus ?? null;
    if (current !== next) changed.push({ id: String(e._id), employeeCode: e.employeeCode, from: current, to: next });
    if (current !== next || e.allocationComputedOn !== day) groups[next ?? 'none'].push(e._id);
  }
  if (!dryRun) {
    /*
     * The first derivation for an employee keeps the value it replaces, so
     * migration 015's revert can restore it whichever ran first: the
     * migration, the daily job or a read.
     */
    for (const e of employees) {
      if (e.allocationComputedOn) continue;
      await Employee.updateOne(
        { _id: e._id, allocationMigrationBackup: { $exists: false } },
        { $set: { allocationMigrationBackup: e.allocationStatus ?? MIGRATION_NOT_SET } }
      );
    }
    for (const [key, ids] of Object.entries(groups)) {
      if (!ids.length) continue;
      await Employee.updateMany({ _id: { $in: ids } }, { $set: { allocationStatus: key === 'none' ? null : key, allocationComputedOn: day } });
    }
  }
  return { scanned: employees.length, changed };
}

/** Recomputes for the employees on a project (after a project status or date change). */
export async function recomputeForProject(projectId) {
  const ids = await ProjectAssignment.distinct('employee', { project: projectId });
  if (!ids.length) return { scanned: 0, changed: [] };
  return recomputeAllocation({ employeeIds: ids });
}

let freshOn = null;

/** Once per process per IST day, before allocation is read, recompute everyone. */
export async function ensureAllocationFresh() {
  const day = todayKey();
  if (freshOn === day) return;
  try {
    await recomputeAllocation({ day });
    freshOn = day;
  } catch (error) {
    // A failed refresh leaves yesterday's derivation in place; it is retried on the next read.
    logger.warn(`Allocation refresh failed: ${error.message}`);
  }
}

/** Test seam: forget the per-day memo. */
export function resetAllocationMemo() {
  freshOn = null;
}

export default { recomputeAllocation, recomputeForProject, ensureAllocationFresh, deriveAllocation, coversDay, ALLOCATION_DERIVED_MESSAGE };
