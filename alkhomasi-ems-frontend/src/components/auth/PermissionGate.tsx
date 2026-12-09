import React from 'react';
import { useAuth } from '../../context/AuthContext';
import { usePermission, ActionType, ResourceType } from '../../hooks/usePermission';
import { UserRole } from '../../config/permissions';

export interface PermissionGateProps {
  permission?: string | string[];
  allPermissions?: string[];
  anyPermission?: string[];
  action?: ActionType;
  resource?: ResourceType;
  role?: UserRole | UserRole[];
  requireAll?: boolean;
  fallback?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * PermissionGate conditionally renders UI elements based on user permissions or authorization rules.
 * Examples:
 * <PermissionGate permission={PERMISSIONS.EMPLOYEES_CREATE}>
 *   <Button>Add Employee</Button>
 * </PermissionGate>
 *
 * <PermissionGate action="create" resource="employees">
 *   <Button>Add Employee</Button>
 * </PermissionGate>
 */
export const PermissionGate: React.FC<PermissionGateProps> = ({
  permission,
  allPermissions,
  anyPermission,
  action,
  resource,
  role,
  requireAll = false,
  fallback = null,
  children,
}) => {
  const { currentUser } = useAuth();
  const { hasAllPermissions, hasAnyPermission, can } = usePermission();

  if (!currentUser) {
    return <>{fallback}</>;
  }

  // Check role requirement if specified
  if (role) {
    const roles = Array.isArray(role) ? role : [role];
    if (!roles.includes(currentUser.role)) {
      return <>{fallback}</>;
    }
  }

  // Check action + resource if specified
  if (action && resource) {
    if (!can(action, resource)) {
      return <>{fallback}</>;
    }
  }

  // Check explicit allPermissions array
  if (allPermissions && allPermissions.length > 0) {
    if (!hasAllPermissions(allPermissions)) {
      return <>{fallback}</>;
    }
  }

  // Check explicit anyPermission array
  if (anyPermission && anyPermission.length > 0) {
    if (!hasAnyPermission(anyPermission)) {
      return <>{fallback}</>;
    }
  }

  // Check single or array permission prop
  if (permission) {
    const perms = Array.isArray(permission) ? permission : [permission];
    const isGranted = requireAll ? hasAllPermissions(perms) : hasAnyPermission(perms);
    if (!isGranted) {
      return <>{fallback}</>;
    }
  }

  return <>{children}</>;
};

// Convenient Aliases
export const PermissionGuard = PermissionGate;
export const Can = PermissionGate;
