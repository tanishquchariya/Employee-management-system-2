import { createSelector } from '@reduxjs/toolkit';
import type { RootState } from './index';

// --- Auth Selectors ---
export const selectAuthState = (state: RootState) => state.auth;
export const selectCurrentUser = (state: RootState) => state.auth.currentUser;
export const selectIsAuthenticated = (state: RootState) => state.auth.isAuthenticated;
export const selectAuthLoading = (state: RootState) => state.auth.isLoading;
export const selectAuthToken = (state: RootState) => state.auth.token;

export const selectCurrentUserRole = createSelector(
  [selectCurrentUser],
  (user) => user?.role || 'Guest'
);

export const selectIsSuperAdmin = createSelector(
  [selectCurrentUserRole],
  (role) => role === 'Super Admin'
);

export const selectIsAdminOrSuperAdmin = createSelector(
  [selectCurrentUserRole],
  (role) => role === 'Super Admin' || role === 'HR Admin'
);

export const selectUserInitials = createSelector(
  [selectCurrentUser],
  (user) => {
    if (!user) return 'U';
    if (user.name) {
      const parts = user.name.trim().split(' ');
      if (parts.length >= 2) return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
      return parts[0][0].toUpperCase();
    }
    return user.email ? user.email[0].toUpperCase() : 'U';
  }
);

// --- User Profile Selectors ---
export const selectUserProfileState = (state: RootState) => state.userProfile;
export const selectIsEditingProfile = (state: RootState) => state.userProfile.isEditing;

// --- Permissions Selectors ---
export const selectPermissionsState = (state: RootState) => state.permissions;
export const selectRolePermissionsMatrix = (state: RootState) => state.permissions.rolePermissionsMatrix;
export const selectRbacVersion = (state: RootState) => state.permissions.rbacVersion;

// --- Sidebar Selectors ---
export const selectSidebarState = (state: RootState) => state.sidebar;
export const selectIsSidebarCollapsed = (state: RootState) => state.sidebar.isCollapsed;
export const selectIsMobileSidebarOpen = (state: RootState) => state.sidebar.isMobileOpen;

// --- Theme Selectors ---
export const selectThemeState = (state: RootState) => state.theme;
export const selectThemeMode = (state: RootState) => state.theme.themeMode;
export const selectResolvedTheme = (state: RootState) => state.theme.resolvedTheme;
export const selectThemeSettings = (state: RootState) => state.theme.themeSettings;

// --- Notifications Selectors ---
export const selectNotificationsState = (state: RootState) => state.notifications;
export const selectNotificationFilters = (state: RootState) => state.notifications.filters;

// --- Filters Selectors ---
export const selectFiltersState = (state: RootState) => state.filters;
export const selectEmployeeFilters = (state: RootState) => state.filters.employee;
export const selectAuditLogFilters = (state: RootState) => state.filters.auditLog;
export const selectLeaveFilters = (state: RootState) => state.filters.leave;
export const selectPayrollFilters = (state: RootState) => state.filters.payroll;

export const selectActiveEmployeeFiltersCount = createSelector(
  [selectEmployeeFilters],
  (filters) => {
    let count = 0;
    if (filters.search) count++;
    if (filters.department && filters.department !== 'all') count++;
    if (filters.status && filters.status !== 'all') count++;
    if (filters.role && filters.role !== 'all') count++;
    return count;
  }
);

// --- UI Selectors ---
export const selectUiState = (state: RootState) => state.ui;
export const selectModals = (state: RootState) => state.ui.modals;
export const selectIsGlobalSearchOpen = (state: RootState) => state.ui.isGlobalSearchOpen;
export const selectGlobalSearchQuery = (state: RootState) => state.ui.globalSearchQuery;
export const selectGlobalLoading = (state: RootState) => state.ui.globalLoading;
