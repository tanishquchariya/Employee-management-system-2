import React, { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { queryKeys } from '../../lib/queryKeys';
import { roleService } from '../../services/role.service';
import { Lock, Search, Check, X, Save, RotateCcw } from 'lucide-react';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Card } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '../../components/ui/Table';
import { useAppDispatch, useAppSelector } from '../../store/hooks';
import {
  selectRolePermissionsMatrix,
  setRolePermissionsMatrix,
  resetPermissionsToDefaults,
} from '../../store/slices/permissionsSlice';
import {
  ALL_ROLES,
  PERMISSION_CATALOG,
  saveRolePermissionsMatrix,
  UserRole,
  PERMISSIONS,
} from '../../config/permissions';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';

export const PermissionsPage: React.FC = () => {
  const { addToast } = useToast();
  const { hasPermission } = useAuth();
  const dispatch = useAppDispatch();
  const reduxMatrix = useAppSelector(selectRolePermissionsMatrix);

  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [prevReduxMatrix, setPrevReduxMatrix] = useState(reduxMatrix);
  const [matrix, setMatrix] = useState<Record<UserRole, string[]>>(reduxMatrix);

  if (prevReduxMatrix !== reduxMatrix) {
    setPrevReduxMatrix(reduxMatrix);
    setMatrix(reduxMatrix);
  }


  /*
   * ─────────────────────────────────────────────────────────────────────────
   * THE RBAC SCREEN NOW SHOWS WHAT IS STORED, NOT WHAT WAS COMPILED IN.
   *
   * It rendered `selectRolePermissionsMatrix`, which the store seeds from
   * `DEFAULT_ROLE_PERMISSIONS` plus localStorage. `roleService.getMatrix()` and
   * `GET /roles/matrix` both existed and were called from nowhere — so an
   * administrator opening this page after someone else had saved was editing
   * the defaults, and saving would silently revert the other person's change.
   *
   * The fetch is gated on `roles.view`, which everyone who can reach this
   * screen holds. Its result seeds Redux so the two stay in step.
   * ─────────────────────────────────────────────────────────────────────────
   */
  const { isError: matrixFailed, refetch: refetchMatrix } = useQuery({
    queryKey: queryKeys.roles.matrix(),
    queryFn: async () => {
      const stored = await roleService.getMatrix();
      dispatch(setRolePermissionsMatrix(stored));
      return stored;
    },
    staleTime: 30_000,
  });

  const canManageRoles = hasPermission(PERMISSIONS.ROLES_MANAGE);

  const categories = ['All', ...Array.from(new Set(PERMISSION_CATALOG.map((p) => p.category)))];

  const filteredPermissions = PERMISSION_CATALOG.filter((p) => {
    const matchesCategory = selectedCategory === 'All' || p.category === selectedCategory;
    const matchesSearch =
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      p.category.toLowerCase().includes(search.toLowerCase()) ||
      p.key.toLowerCase().includes(search.toLowerCase()) ||
      p.description.toLowerCase().includes(search.toLowerCase());
    return matchesCategory && matchesSearch;
  });

  const togglePermission = (role: UserRole, permKey: string) => {
    if (role === 'Super Admin') {
      addToast({
        title: 'Access Guard',
        message: 'Super Admin permissions cannot be restricted.',
        type: 'info',
      });
      return;
    }

    setMatrix((prev) => {
      const currentRolePerms = prev[role] || [];
      const has = currentRolePerms.includes(permKey);
      const updated = has
        ? currentRolePerms.filter((k) => k !== permKey)
        : [...currentRolePerms, permKey];

      return {
        ...prev,
        [role]: updated,
      };
    });
  };

  /*
   * ─────────────────────────────────────────────────────────────────────
   * THIS SCREEN SAVED NOTHING, AND THE RUNBOOK TELLS OPERATORS TO USE IT.
   *
   * `handleSaveMatrix` dispatched to Redux and called
   * `saveRolePermissionsMatrix`, which — despite the name — also only
   * dispatches to Redux. Permissions appeared to save, survived navigation
   * within the app, and vanished on reload. Nothing reached the server.
   *
   * `roleService.saveMatrix()` and `PUT /roles/matrix` both already existed.
   * This page simply never imported the service.
   *
   * It matters beyond this screen: the deployment runbook's Step 3 says that on
   * a database with stored `Role` documents the code defaults are inert and
   * grants — `audit.view` and `audit.export` among them — must go through the
   * RBAC screen. This is the RBAC screen.
   *
   * The Redux dispatch is kept and now runs only AFTER the server accepts, so
   * the in-memory matrix cannot diverge from the stored one.
   * ─────────────────────────────────────────────────────────────────────
   */
  const saveMutation = useMutation({
    mutationFn: () => roleService.saveMatrix(matrix),
    onSuccess: () => {
      dispatch(setRolePermissionsMatrix(matrix));
      saveRolePermissionsMatrix(matrix);
      addToast({
        title: 'Permissions Saved',
        /*
         * The old wording — "Sessions pick it up on their next request" — was
         * true of ENFORCEMENT and false of every other client's UI, which gated
         * on compiled-in defaults forever. Permissions now travel in the auth
         * payload, so another user's interface updates when their session next
         * refreshes or they sign in again; it is not instant, and saying so is
         * the difference between a true sentence and a useful one.
         */
        message:
          'Saved. The API enforces the new matrix immediately; other signed-in users see their interface update when their session next refreshes.',
        type: 'success',
      });
    },
    onError: (err: unknown) =>
      addToast({
        title: 'Permissions not saved',
        message: err instanceof Error ? err.message : 'The server refused the change. Nothing was altered.',
        type: 'error',
      }),
  });

  const resetMutation = useMutation({
    mutationFn: () => roleService.resetToDefaults(),
    onSuccess: () => {
      dispatch(resetPermissionsToDefaults());
      addToast({
        title: 'Matrix Reset',
        message: 'Role permissions have been restored to their defaults on the server.',
        type: 'info',
      });
    },
    onError: (err: unknown) =>
      addToast({
        title: 'Matrix not reset',
        message: err instanceof Error ? err.message : 'The server refused the change. Nothing was altered.',
        type: 'error',
      }),
  });

  const handleSaveMatrix = () => saveMutation.mutate();
  const handleResetToDefault = () => resetMutation.mutate();

  return (
    <div className="space-y-6">
      {matrixFailed && (
        /*
         * Editing a matrix you cannot read is how one administrator silently
         * reverts another's change. If the stored matrix could not be loaded,
         * the grid below is showing defaults, and saving would overwrite
         * whatever is actually stored — so say so before they touch it.
         */
        <div
          role="alert"
          className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs font-semibold text-amber-700 dark:text-amber-400 flex items-center justify-between gap-3"
        >
          <span>
            The stored permission matrix could not be loaded. The grid below shows system defaults —
            saving now would overwrite what is currently stored.
          </span>
          <button
            type="button"
            onClick={() => { void refetchMatrix(); }}
            className="shrink-0 rounded-lg border border-amber-500/40 px-2.5 py-1 font-bold"
          >
            Retry
          </button>
        </div>
      )}

      <Breadcrumbs
        items={[
          { label: 'Administration', href: '/users' },
          { label: 'Permissions Matrix' },
        ]}
      />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground tracking-tight flex items-center gap-2">
            <Lock className="h-6 w-6 text-primary" />
            Centralized Governance Permissions Matrix
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Manage granular functional permissions for every role. Changes apply to all users of the role at once.
          </p>
        </div>

        {canManageRoles && (
          <div className="flex items-center gap-2 shrink-0">
            <Button variant="outline" size="sm" onClick={handleResetToDefault} className="gap-1.5 font-bold">
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset Defaults</span>
            </Button>
            <Button size="sm" onClick={handleSaveMatrix} className="gap-1.5 font-bold">
              <Save className="h-3.5 w-3.5" />
              <span>Save Matrix</span>
            </Button>
          </div>
        )}
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search permission key, category or description..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9 text-xs"
          />
        </div>

        {/* Category Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setSelectedCategory(cat)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                selectedCategory === cat
                  ? 'bg-primary text-primary-foreground shadow-2xs'
                  : 'bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Matrix Table Card */}
      <Card className="border-border shadow-xs overflow-hidden">
        <Table className="text-xs">
          <TableHeader>
            <TableRow>
              <TableHead className="p-3.5 min-w-[240px]">Permission Definition</TableHead>
              <TableHead className="p-3.5 w-28">Category</TableHead>
              {ALL_ROLES.map((role) => (
                <TableHead key={role} className="p-3 text-center min-w-[90px]">
                  <div className="truncate text-[10px] font-extrabold">{role}</div>
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredPermissions.map((perm) => (
              <TableRow key={perm.key}>
                <TableCell className="p-3.5">
                  <div className="font-extrabold text-foreground">{perm.name}</div>
                  <div className="text-[10px] font-mono text-muted-foreground">{perm.key}</div>
                  <p className="text-[11px] text-muted-foreground mt-0.5 line-clamp-1">{perm.description}</p>
                </TableCell>
                <TableCell className="p-3.5">
                  <Badge variant="outline" className="text-[10px] font-semibold">
                    {perm.category}
                  </Badge>
                </TableCell>
                {ALL_ROLES.map((role) => {
                  const isGranted = (matrix[role] || []).includes(perm.key) || role === 'Super Admin';
                  return (
                    <TableCell key={role} className="p-3 text-center">
                      <button
                        type="button"
                        disabled={!canManageRoles || role === 'Super Admin'}
                        onClick={() => canManageRoles && togglePermission(role, perm.key)}
                        className={`p-1.5 rounded-lg transition-all ${
                          canManageRoles && role !== 'Super Admin' ? 'cursor-pointer' : 'cursor-not-allowed opacity-80'
                        } ${
                          isGranted
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/25'
                            : 'bg-muted/40 text-muted-foreground/40 hover:bg-muted'
                        }`}
                      >
                        {isGranted ? (
                          <Check className="h-4 w-4 mx-auto font-black" />
                        ) : (
                          <X className="h-4 w-4 mx-auto" />
                        )}
                      </button>
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
};
