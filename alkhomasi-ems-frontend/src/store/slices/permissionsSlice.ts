import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import { UserRole, DEFAULT_ROLE_PERMISSIONS } from '../../config/permissions';
import type { RootState } from '../index';

export interface PermissionsState {
  rolePermissionsMatrix: Record<UserRole, string[]>;
  rbacVersion: number;
  isLoading: boolean;
  error: string | null;
}

function getInitialPermissionsMatrix(): Record<UserRole, string[]> {
  if (typeof window !== 'undefined') {
    // 1. Migrate & synchronize legacy localStorage matrix into Redux state on initialization
    const legacyStored = localStorage.getItem('workpulse_rbac_matrix_v1');
    if (legacyStored) {
      try {
        const parsed = JSON.parse(legacyStored);
        const matrix = { ...DEFAULT_ROLE_PERMISSIONS, ...parsed };
        // Clean up duplicate permission state from localStorage
        localStorage.removeItem('workpulse_rbac_matrix_v1');
        return matrix;
      } catch (e) {
        console.error('Failed to parse legacy RBAC matrix from localStorage:', e);
        localStorage.removeItem('workpulse_rbac_matrix_v1');
      }
    }

    // 2. Synchronize persisted system settings into Redux state on initialization
    try {
      const rawSettings = localStorage.getItem('workpulse_system_settings');
      if (rawSettings) {
        const settings = JSON.parse(rawSettings);
        if (settings?.rolePermissions && Array.isArray(settings.rolePermissions)) {
          const matrix = { ...DEFAULT_ROLE_PERMISSIONS };
          settings.rolePermissions.forEach((rc: { role: UserRole; permissions: string[] }) => {
            if (rc.role && Array.isArray(rc.permissions)) {
              matrix[rc.role] = rc.permissions;
            }
          });
          return matrix;
        }
      }
    } catch {
      // Fallback to defaults
    }
  }

  return { ...DEFAULT_ROLE_PERMISSIONS };
}

const initialState: PermissionsState = {
  rolePermissionsMatrix: getInitialPermissionsMatrix(),
  rbacVersion: 0,
  isLoading: false,
  error: null,
};

export const permissionsSlice = createSlice({
  name: 'permissions',
  initialState,
  reducers: {
    setRolePermissionsMatrix: (state, action: PayloadAction<Record<UserRole, string[]>>) => {
      state.rolePermissionsMatrix = action.payload;
      state.rbacVersion += 1;
    },
    updateRolePermissions: (state, action: PayloadAction<{ role: UserRole; permissions: string[] }>) => {
      state.rolePermissionsMatrix[action.payload.role] = action.payload.permissions;
      state.rbacVersion += 1;
    },
    resetPermissionsToDefaults: (state) => {
      state.rolePermissionsMatrix = { ...DEFAULT_ROLE_PERMISSIONS };
      state.rbacVersion += 1;
    },
    incrementRbacVersion: (state) => {
      state.rbacVersion += 1;
    },
  },
});

export const {
  setRolePermissionsMatrix,
  updateRolePermissions,
  resetPermissionsToDefaults,
  incrementRbacVersion,
} = permissionsSlice.actions;

export const selectPermissionsState = (state: RootState) => state.permissions;
export const selectRolePermissionsMatrix = (state: RootState) => state.permissions.rolePermissionsMatrix;
export const selectRbacVersion = (state: RootState) => state.permissions.rbacVersion;

export default permissionsSlice.reducer;
