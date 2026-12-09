import React, { useState } from 'react';
import { useErrorModeVersion } from '../../components/hooks/useErrorModeVersion';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, Check, Save, RotateCcw } from 'lucide-react';

import { roleService } from '../../services/role.service';
import { queryKeys } from '../../lib/queryKeys';
import { useAuth } from '../../context/AuthContext';
import { useAppDispatch, useAppSelector } from '../../store/hooks';
import {
  selectRolePermissionsMatrix,
  updateRolePermissions,
  resetPermissionsToDefaults,
} from '../../store/slices/permissionsSlice';
import { StateView } from '../../components/common/StateView';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../components/ui/Card';
import {
  PERMISSION_CATALOG,
  PERMISSIONS,
  saveRolePermissionsMatrix,
  UserRole,
} from '../../config/permissions';
import { useToast } from '../../context/ToastContext';
import { errorMessage } from '../../lib/errorHandler';
import type { RoleDefinition } from '../../types/roles';

export const RolesPage: React.FC = () => {
  const queryClient = useQueryClient();
  const dispatch = useAppDispatch();
  const reduxMatrix = useAppSelector(selectRolePermissionsMatrix);
  const { hasPermission } = useAuth();
  const { addToast } = useToast();

  const [selectedRoleId, setSelectedRoleId] = useState<string>('role-1');
  const [editedPermissions, setEditedPermissions] = useState<Record<string, string[]>>({});
  const [savedSuccess, setSavedSuccess] = useState(false);
  const listenErrorToggle = useErrorModeVersion();


  const {
    data: roles = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: queryKeys.roles.list({ listenErrorToggle }),
    queryFn: () => roleService.getRoles(),
  });

  const selectedRole = roles.find((r) => r.id === selectedRoleId) || roles[0];
  const handleSelectRole = (id: string) => setSelectedRoleId(id);

  const activePermissions = editedPermissions[selectedRoleId] ?? (
    selectedRole
      ? reduxMatrix[selectedRole.name as UserRole] || selectedRole.permissions || []
      : []
  );

  const updateMutation = useMutation({
    mutationFn: async ({ roleName, permissions }: { roleName: UserRole; permissions: string[] }) => {
      dispatch(updateRolePermissions({ role: roleName, permissions }));
      const updatedMatrix = { ...reduxMatrix, [roleName]: permissions };
      saveRolePermissionsMatrix(updatedMatrix);

      if (selectedRole) {
        await roleService.updateRolePermissions(selectedRole.id, permissions);
      }
    },
    onMutate: async ({ roleName, permissions }) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.roles.all });
      const previousRoles = queryClient.getQueryData<RoleDefinition[]>(queryKeys.roles.list({ listenErrorToggle }));
      if (previousRoles) {
        queryClient.setQueryData<RoleDefinition[]>(
          queryKeys.roles.list({ listenErrorToggle }),
          previousRoles.map((r) => (r.name === roleName ? { ...r, permissions } : r))
        );
      }
      return { previousRoles };
    },
    onError: (err, _vars, context) => {
      if (context?.previousRoles) {
        queryClient.setQueryData(queryKeys.roles.list({ listenErrorToggle }), context.previousRoles);
      }
      addToast({
        title: 'Error Saving Permissions',
        message: errorMessage(err, 'Failed to update role permissions.'),
        type: 'error',
      });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.roles.all });
    },
    onSuccess: () => {
      setSavedSuccess(true);
      addToast({
        title: 'Permissions Matrix Saved',
        message: 'Centralized RBAC permissions updated successfully.',
        type: 'success',
      });
      setTimeout(() => setSavedSuccess(false), 3000);
    },
  });

  // Group permission catalog by category
  const categories = Array.from(new Set(PERMISSION_CATALOG.map((p) => p.category)));

  const handleTogglePermission = (permKey: string) => {
    if (selectedRole?.name === 'Super Admin') {
      addToast({
        title: 'System Protection',
        message: 'Super Admin permissions are immutable to prevent locked-out states.',
        type: 'info',
      });
      return;
    }

    const updated = activePermissions.includes(permKey)
      ? activePermissions.filter((p) => p !== permKey)
      : [...activePermissions, permKey];

    setEditedPermissions((prev) => ({
      ...prev,
      [selectedRoleId]: updated,
    }));
  };

  const handleSave = () => {
    if (selectedRole) {
      updateMutation.mutate({ roleName: selectedRole.name as UserRole, permissions: activePermissions });
    }
  };

  /*
   * ─────────────────────────────────────────────────────────────────────────
   * THIS RESET NOTHING ON THE SERVER, AND THAT WAS WORSE THAN A NO-OP.
   *
   * It dispatched `resetPermissionsToDefaults()` to Redux and announced "All
   * system role permissions restored to defaults." — so from that moment this
   * browser gated its UI on the compiled-in defaults while the backend went on
   * enforcing the stored `Role` documents. The two disagreed, silently, and the
   * screen said the opposite.
   *
   * `roleService.resetToDefaults()` and `POST /roles/reset` both already
   * existed; `PermissionsPage` — the other RBAC screen — has always called
   * them. The local dispatch now runs only AFTER the server accepts, which is
   * the same ordering that page uses and for the same reason.
   * ─────────────────────────────────────────────────────────────────────────
   */
  const resetMutation = useMutation({
    mutationFn: () => roleService.resetToDefaults(),
    onSuccess: () => {
      dispatch(resetPermissionsToDefaults());
      setEditedPermissions({});
      queryClient.invalidateQueries({ queryKey: queryKeys.roles.all });
      addToast({
        title: 'Defaults restored',
        message: 'Role permissions have been restored to their defaults on the server.',
        type: 'success',
      });
    },
    onError: (err: unknown) =>
      addToast({
        title: 'Defaults not restored',
        message: err instanceof Error ? err.message : 'The server refused the change. Nothing was altered.',
        type: 'error',
      }),
  });

  const handleResetDefaults = () => {
    resetMutation.mutate();
  };

  const canManageRoles = hasPermission(PERMISSIONS.ROLES_MANAGE);

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: 'Roles & Permissions' }]} />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-foreground flex items-center gap-2">
            <ShieldCheck className="h-6 w-6 text-primary" />
            Role-Based Access Control (RBAC) Engine
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Configure centralized permission matrices across all Enterprise user roles.
          </p>
        </div>

        {canManageRoles && (
          <div className="flex items-center gap-2 shrink-0">
            <Button variant="outline" size="sm" onClick={handleResetDefaults} className="gap-1.5 font-bold">
              <RotateCcw className="h-3.5 w-3.5" /> Reset Defaults
            </Button>
            <Button
              onClick={handleSave}
              isLoading={updateMutation.isPending}
              className="gap-1.5 font-bold"
            >
              <Save className="h-4 w-4" /> Save Permission Matrix
            </Button>
          </div>
        )}
      </div>

      {savedSuccess && (
        <div className="p-3 bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 rounded-xl text-xs font-bold flex items-center gap-2">
          <Check className="h-4 w-4" /> Role permission matrix updated successfully!
        </div>
      )}

      <StateView
        isLoading={isLoading}
        isError={isError}
        errorMessage={error instanceof Error ? error.message : undefined}
        onRetry={() => refetch()}
      >
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Roles Selector List */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Defined System User Roles
            </h3>

            {roles.map((role) => (
              <Card
                key={role.id}
                onClick={() => handleSelectRole(role.id)}
                className={`cursor-pointer transition-all border ${
                  selectedRoleId === role.id
                    ? 'border-primary ring-1 ring-primary bg-primary/5'
                    : 'hover:border-border'
                }`}
              >
                <CardContent className="p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="font-extrabold text-sm text-foreground flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 text-primary" />
                      {role.name}
                    </h4>
                    <Badge variant="outline">{role.userCount} Users</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground line-clamp-2">{role.description}</p>
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Permissions Matrix Checklist for Selected Role */}
          {selectedRole && (
            <Card className="lg:col-span-2">
              <CardHeader className="border-b pb-4">
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-base flex items-center gap-2">
                      <span>Permissions Matrix for {selectedRole.name}</span>
                      {selectedRole.isSystem && (
                        <Badge variant="secondary" className="text-[10px]">
                          System Role
                        </Badge>
                      )}
                    </CardTitle>
                    <CardDescription className="text-xs mt-0.5">
                      Toggle operational privileges for users assigned to the {selectedRole.name} role.
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>

              <CardContent className="p-6 space-y-6">
                {categories.map((category) => {
                  const categoryPerms = PERMISSION_CATALOG.filter((p) => p.category === category);

                  return (
                    <div key={category} className="space-y-3">
                      <h4 className="text-xs font-extrabold uppercase tracking-wider text-primary border-b pb-1">
                        {category} Permissions
                      </h4>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {categoryPerms.map((p) => {
                          const isChecked = activePermissions.includes(p.key) || selectedRole.name === 'Super Admin';
                          return (
                            <div
                              key={p.key}
                              onClick={() => canManageRoles && handleTogglePermission(p.key)}
                              className={`flex items-start justify-between p-3 rounded-xl border transition-all ${
                                canManageRoles && selectedRole.name !== 'Super Admin'
                                  ? 'cursor-pointer hover:bg-muted/50'
                                  : 'cursor-not-allowed opacity-90'
                              } ${isChecked ? 'bg-primary/5 border-primary/30' : 'bg-card'}`}
                            >
                              <div className="pr-2">
                                <p className="text-xs font-bold text-foreground">{p.name}</p>
                                <p className="text-[10px] font-mono text-muted-foreground">{p.key}</p>
                                <p className="text-[10px] text-muted-foreground mt-0.5">{p.description}</p>
                              </div>

                              <input
                                type="checkbox"
                                checked={isChecked}
                                disabled={!canManageRoles || selectedRole.name === 'Super Admin'}
                                onChange={() => handleTogglePermission(p.key)}
                                className="h-4 w-4 rounded border-input text-primary focus:ring-primary cursor-pointer shrink-0 mt-1"
                              />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          )}
        </div>
      </StateView>
    </div>
  );
};
