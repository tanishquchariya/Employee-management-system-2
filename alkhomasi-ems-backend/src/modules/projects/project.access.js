/**
 * Who may see and act on which project. Derived from permissions only:
 *
 *   projects.view / manage_all  every project
 *   projects.manage             projects the caller manages
 *   projects.view_dept          projects owned by, or staffed from, the caller's department
 *   projects.view_own           projects the caller is assigned to
 *
 * Money (contract value, rates, milestone amounts) is shown only to callers
 * who can see every project or who manage this one.
 */
import { Employee, SEPARATED } from '../../models/employee.model.js';
import { ProjectAssignment } from '../../models/projectAssignment.model.js';
import { Project } from '../../models/project.model.js';
import { User } from '../../models/user.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { userHasPermission } from '../../middleware/rbac.middleware.js';
import { getPermissionsForRole } from '../../middleware/auth.middleware.js';
import { PERMISSIONS, ROLES } from '../../config/permissions.js';

export async function projectAccess(user) {
  const has = (p) => userHasPermission(user, p);
  const [view, manageAll, manage, viewDept, viewOwn, approve, viewFull] = await Promise.all([
    has(PERMISSIONS.PROJECTS_VIEW), has(PERMISSIONS.PROJECTS_MANAGE_ALL), has(PERMISSIONS.PROJECTS_MANAGE),
    has(PERMISSIONS.PROJECTS_VIEW_DEPT), has(PERMISSIONS.PROJECTS_VIEW_OWN), has(PERMISSIONS.TIMESHEETS_APPROVE),
    has(PERMISSIONS.EMPLOYEES_VIEW_FULL),
  ]);
  const employeeId = user?.employeeId ? String(user.employeeId) : null;
  let departmentId = null;
  if (viewDept && employeeId) {
    const self = await Employee.findById(employeeId).select('department').lean();
    departmentId = self?.department ? String(self.department) : null;
  }
  return {
    viewAll: view || manageAll, manageAll, manage, viewDept, viewOwn, approve, viewFull, employeeId, departmentId,
  };
}

/** Ids of the projects the caller may read, or null for "all". */
export async function visibleProjectIds(access) {
  if (access.viewAll) return null;
  const ids = new Set();
  if (access.employeeId && (access.manage || access.approve)) {
    for (const p of await Project.find({ projectManager: access.employeeId }).select('_id').lean()) ids.add(String(p._id));
  }
  if (access.employeeId && access.viewOwn) {
    for (const id of await ProjectAssignment.distinct('project', { employee: access.employeeId })) ids.add(String(id));
  }
  if (access.departmentId) {
    for (const p of await Project.find({ department: access.departmentId }).select('_id').lean()) ids.add(String(p._id));
    const members = await Employee.find({ department: access.departmentId }).select('_id').lean();
    if (members.length) {
      const staffed = await ProjectAssignment.distinct('project', { employee: { $in: members.map((m) => m._id) } });
      for (const id of staffed) ids.add(String(id));
    }
  }
  return [...ids];
}

export function managesProject(access, project) {
  if (access.manageAll) return true;
  return Boolean(access.manage && access.employeeId && String(project.projectManager?._id ?? project.projectManager) === access.employeeId);
}

/** Approval right over a project's hours (the manager, or anyone holding manage_all). */
export function approvesProject(access, project) {
  if (!access.approve) return false;
  if (access.manageAll) return true;
  return Boolean(access.employeeId && String(project.projectManager?._id ?? project.projectManager) === access.employeeId);
}

export async function assertCanSee(access, project) {
  const ids = await visibleProjectIds(access);
  if (ids === null || ids.includes(String(project._id))) return;
  throw ApiError.forbidden('You may only view projects you manage, are assigned to, or that your department staffs.');
}

export function assertCanManage(access, project) {
  if (managesProject(access, project)) return;
  throw ApiError.forbidden(`Only the project manager of ${project.code} (or an administrator) can change it.`);
}

/**
 * Why an employee cannot be a project manager, or null when they can: they must
 * be current and sign in with a role that can manage projects.
 */
export async function projectManagerProblem(employeeId) {
  const employee = await Employee.findById(employeeId).select('employeeCode firstName lastName status').lean();
  if (!employee) return 'The selected project manager does not exist.';
  const label = `${employee.firstName} ${employee.lastName} (${employee.employeeCode})`;
  if (employee.status === SEPARATED) return `${label} has left the organisation.`;
  const user = await User.findOne({ employeeId: employee._id, isActive: true }).select('role').lean();
  if (!user) return `${label} has no active user account, so cannot manage a project.`;
  if (user.role === ROLES.SUPER_ADMIN) return null;
  const granted = await getPermissionsForRole(user.role);
  if (granted.includes(PERMISSIONS.PROJECTS_MANAGE) || granted.includes(PERMISSIONS.PROJECTS_MANAGE_ALL)) return null;
  return `${label} signs in as ${user.role}, which cannot manage projects. Give them the Project Manager role first.`;
}

/** Current employees who could be named project manager. */
export async function eligibleManagers() {
  const users = await User.find({ isActive: true, employeeId: { $ne: null } }).select('role employeeId').lean();
  const roles = [...new Set(users.map((u) => u.role))];
  const allowed = new Set();
  for (const role of roles) {
    if (role === ROLES.SUPER_ADMIN) { allowed.add(role); continue; }
    const granted = await getPermissionsForRole(role);
    if (granted.includes(PERMISSIONS.PROJECTS_MANAGE) || granted.includes(PERMISSIONS.PROJECTS_MANAGE_ALL)) allowed.add(role);
  }
  const roleByEmployee = new Map(users.filter((u) => allowed.has(u.role)).map((u) => [String(u.employeeId), u.role]));
  if (!roleByEmployee.size) return [];
  const employees = await Employee.find({ _id: { $in: [...roleByEmployee.keys()] }, status: { $ne: SEPARATED } })
    .select('firstName lastName employeeCode designation').sort({ firstName: 1, lastName: 1 }).lean();
  return employees.map((e) => ({
    id: String(e._id), name: `${e.firstName} ${e.lastName}`, employeeCode: e.employeeCode, designation: e.designation,
    role: roleByEmployee.get(String(e._id)),
  }));
}

export default { projectAccess, visibleProjectIds, managesProject, approvesProject, assertCanSee, assertCanManage, projectManagerProblem, eligibleManagers };
