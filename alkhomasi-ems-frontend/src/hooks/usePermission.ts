import { useCallback, useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import { useAppSelector } from '../store/hooks';
import { selectRolePermissionsMatrix } from '../store/slices/permissionsSlice';
import {
  PERMISSIONS,
  PermissionKey,
  UserRole,
  canAccessApiEndpoint as checkApiEndpointPermission,
  getRoleMetaData,
  getRolePermissions,
} from '../config/permissions';

export type ActionType =
  | 'view'
  | 'create'
  | 'add'
  | 'edit'
  | 'update'
  | 'delete'
  | 'remove'
  | 'manage'
  | 'approve'
  | 'clock'
  | 'apply';

export type ResourceType =
  | 'employees'
  | 'employee'
  | 'departments'
  | 'department'
  | 'attendance'
  | 'leave'
  | 'payroll'
  | 'performance'
  | 'roles'
  | 'permissions'
  | 'settings';

export function usePermission() {
  const {
    currentUser,
    hasPermission,
    hasAllPermissions,
    hasAnyPermission,
    canAccessRoute,
  } = useAuth();

  const rolePermissionsMatrix = useAppSelector(selectRolePermissionsMatrix);
  const userRole = (currentUser?.role || 'Guest') as UserRole;
  const isSuperAdmin = userRole === 'Super Admin';
  const roleMetaData = useMemo(() => getRoleMetaData(userRole), [userRole]);
  const userPermissions = useMemo(() => getRolePermissions(userRole, rolePermissionsMatrix), [userRole, rolePermissionsMatrix]);

  /**
   * Action & Resource action helper e.g. can('create', 'employees') or can('view', 'payroll')
   */
  const can = useCallback(
    (action: ActionType, resource: ResourceType): boolean => {
      const act = action.toLowerCase();
      const res = resource.toLowerCase();

      let permKey = '';
      if (res.startsWith('employee')) {
        if (act === 'view') permKey = PERMISSIONS.EMPLOYEES_VIEW;
        else if (act === 'create' || act === 'add') permKey = PERMISSIONS.EMPLOYEES_CREATE;
        else if (act === 'edit' || act === 'update') permKey = PERMISSIONS.EMPLOYEES_EDIT;
        else if (act === 'delete' || act === 'remove') permKey = PERMISSIONS.EMPLOYEES_DELETE;
      } else if (res.startsWith('department')) {
        if (act === 'view') permKey = PERMISSIONS.DEPARTMENTS_VIEW;
        else permKey = PERMISSIONS.DEPARTMENTS_MANAGE;
      } else if (res === 'attendance') {
        if (act === 'clock') permKey = PERMISSIONS.ATTENDANCE_CLOCK;
        else if (act === 'view') permKey = PERMISSIONS.ATTENDANCE_VIEW;
        else permKey = PERMISSIONS.ATTENDANCE_MANAGE;
      } else if (res === 'leave') {
        if (act === 'apply') permKey = PERMISSIONS.LEAVE_APPLY;
        else if (act === 'approve') permKey = PERMISSIONS.LEAVE_APPROVE;
        else permKey = PERMISSIONS.LEAVE_VIEW;
      } else if (res === 'payroll') {
        if (act === 'manage') permKey = PERMISSIONS.PAYROLL_MANAGE;
        else permKey = PERMISSIONS.PAYROLL_VIEW;
      } else if (res === 'performance') {
        if (act === 'manage') permKey = PERMISSIONS.PERFORMANCE_MANAGE;
        else permKey = PERMISSIONS.PERFORMANCE_VIEW;
      } else if (res === 'roles' || res === 'permissions') {
        if (act === 'view') permKey = PERMISSIONS.ROLES_VIEW;
        else permKey = PERMISSIONS.ROLES_MANAGE;
      } else if (res === 'settings') {
        permKey = PERMISSIONS.SETTINGS_MANAGE;
      }

      if (!permKey) return false;
      return hasPermission(permKey);
    },
    [hasPermission]
  );

  const canAccessApiEndpoint = useCallback(
    (method: string, path: string): boolean => {
      return checkApiEndpointPermission(userRole, method, path);
    },
    [userRole]
  );

  return {
    currentUser,
    userRole,
    roleMetaData,
    userPermissions,
    isSuperAdmin,

    // Primary Evaluator Hooks
    hasPermission: (perm: PermissionKey) => hasPermission(perm),
    hasAllPermissions: (perms: PermissionKey[]) => hasAllPermissions(perms),
    hasAnyPermission: (perms: PermissionKey[]) => hasAnyPermission(perms),
    canAccessRoute,
    canAccessApiEndpoint,
    can,

    // Pre-computed convenience flags
    canViewEmployees: hasPermission(PERMISSIONS.EMPLOYEES_VIEW),
    canCreateEmployee: hasPermission(PERMISSIONS.EMPLOYEES_CREATE),
    canEditEmployee: hasPermission(PERMISSIONS.EMPLOYEES_EDIT),
    canDeleteEmployee: hasPermission(PERMISSIONS.EMPLOYEES_DELETE),
    canViewSalary: hasPermission(PERMISSIONS.EMPLOYEES_VIEW_SALARY),

    canViewDepartments: hasPermission(PERMISSIONS.DEPARTMENTS_VIEW),
    canManageDepartments: hasPermission(PERMISSIONS.DEPARTMENTS_MANAGE),

    canClockAttendance: hasPermission(PERMISSIONS.ATTENDANCE_CLOCK),
    canManageAttendance: hasPermission(PERMISSIONS.ATTENDANCE_MANAGE),
    canViewDeptAttendance: hasPermission(PERMISSIONS.ATTENDANCE_VIEW_DEPT),

    canApplyLeave: hasPermission(PERMISSIONS.LEAVE_APPLY),
    canApproveLeave: hasPermission(PERMISSIONS.LEAVE_APPROVE) || hasPermission(PERMISSIONS.LEAVE_APPROVE_DEPT),

    canViewPayroll: hasPermission(PERMISSIONS.PAYROLL_VIEW),
    canManagePayroll: hasPermission(PERMISSIONS.PAYROLL_MANAGE),

    canManagePerformance: hasPermission(PERMISSIONS.PERFORMANCE_MANAGE),
    canManageRoles: hasPermission(PERMISSIONS.ROLES_MANAGE),
    canManageSettings: hasPermission(PERMISSIONS.SETTINGS_MANAGE),

    canViewAudit: hasPermission(PERMISSIONS.AUDIT_VIEW),
    canExportAudit: hasPermission(PERMISSIONS.AUDIT_EXPORT),
  };
}
