import { RoleDefinition } from '../types/roles';
import { UserRole, assertServicePermission, PERMISSIONS } from '../config/permissions';
import { apiClient } from './api/client';

/**
 * The permission matrix is stored and enforced on the server. Local checks here
 * only decide what the UI offers; they are not the access control itself.
 */
export class RoleService {
  async getRoles(): Promise<RoleDefinition[]> {
    assertServicePermission(PERMISSIONS.ROLES_VIEW, 'view roles');
    const res = await apiClient.get<RoleDefinition[]>('/roles');
    return (res.data as RoleDefinition[]) || [];
  }

  async getRoleById(id: string): Promise<RoleDefinition | null> {
    assertServicePermission(PERMISSIONS.ROLES_VIEW, 'view role details');
    const roles = await this.getRoles();
    return roles.find((r) => r.id === id || r.name === id) || null;
  }

  async getMatrix(): Promise<Record<UserRole, string[]>> {
    assertServicePermission(PERMISSIONS.ROLES_VIEW, 'view the permission matrix');
    const res = await apiClient.get<Record<UserRole, string[]>>('/roles/matrix');
    return res.data || ({} as Record<UserRole, string[]>);
  }

  async updateRolePermissions(roleId: string, permissions: string[]): Promise<RoleDefinition> {
    assertServicePermission(PERMISSIONS.ROLES_MANAGE, 'update role permissions');

    const target = await this.getRoleById(roleId);
    if (!target) throw new Error(`No role matching "${roleId}" was found.`);

    const res = await apiClient.put<RoleDefinition>(`/roles/${encodeURIComponent(target.name)}/permissions`, {
      permissions,
    });
    return res.data;
  }

  async saveMatrix(matrix: Record<string, string[]>): Promise<RoleDefinition[]> {
    assertServicePermission(PERMISSIONS.ROLES_MANAGE, 'save the permission matrix');
    const res = await apiClient.put<RoleDefinition[]>('/roles/matrix', { matrix });
    return (res.data as RoleDefinition[]) || [];
  }

  async resetToDefaults(): Promise<RoleDefinition[]> {
    assertServicePermission(PERMISSIONS.ROLES_MANAGE, 'reset role permissions');
    const res = await apiClient.post<RoleDefinition[]>('/roles/reset', {});
    return (res.data as RoleDefinition[]) || [];
  }
}

export const roleService = new RoleService();
