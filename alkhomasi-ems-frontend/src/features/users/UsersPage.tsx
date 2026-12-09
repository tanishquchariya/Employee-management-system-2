import React, { useMemo, useState } from 'react';
import { Avatar } from '../../components/ui/Avatar';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserCog, Plus, Key, UserX, UserCheck, ShieldCheck } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Dialog } from '../../components/ui/Dialog';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { EnterpriseDataTable, ColumnDef } from '../../components/ui/EnterpriseDataTable';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { PERMISSIONS, ALL_ROLES, getRoleMetaData, type UserRole } from '../../config/permissions';
import { queryKeys } from '../../lib/queryKeys';
import { DataLoadError } from '../../components/common/StateView';
import { useEmployeeOptions } from '../shared/useEmployeeOptions';
import { userAdmin, passwordProblems, type AdminUser } from './userAdmin';
import { employeeService } from '../../services/employee.service';

const SUPER_ADMIN: UserRole = 'Super Admin';

/** A sign-in time in IST, or "Never". */
function lastSignIn(value?: string | null): string {
  if (!value) return 'Never';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata',
  }).format(d);
}

type Pending =
  | { kind: 'role'; user: AdminUser }
  | { kind: 'password'; user: AdminUser }
  | { kind: 'deactivate'; user: AdminUser }
  | { kind: 'reactivate'; user: AdminUser }
  | null;

/**
 * Login accounts. Every action here calls the API, which enforces the rules
 * (Super Admin accounts only by a Super Admin, never your own role or account,
 * never the last Super Admin, no login for a Separated employee); the screen
 * hides what it would refuse. No email is sent anywhere: a new or reset
 * password is handed over by the administrator and must be changed at first
 * sign-in.
 */
export const UsersPage: React.FC = () => {
  const { hasPermission, currentUser } = useAuth();
  const { addToast } = useToast();
  const queryClient = useQueryClient();
  const canManage = hasPermission(PERMISSIONS.ROLES_MANAGE);
  const isSuperAdmin = currentUser?.role === SUPER_ADMIN;

  const { data: usersList = [], isLoading, isError: usersFailed, refetch: refetchUsers } = useQuery({
    queryKey: queryKeys.users.list(),
    queryFn: () => userAdmin.list(),
  });

  const [pending, setPending] = useState<Pending>(null);
  const [nextRole, setNextRole] = useState<UserRole | ''>('');
  const [password, setPassword] = useState('');
  const [provisioning, setProvisioning] = useState(false);
  const [newUser, setNewUser] = useState<{ employeeId: string; role: UserRole | ''; password: string }>({ employeeId: '', role: '', password: '' });
  const [formError, setFormError] = useState<string | null>(null);

  const { data: employeeOptions = [] } = useEmployeeOptions({}, { enabled: canManage && provisioning });
  const linked = useMemo(() => new Set(usersList.map((u) => u.employeeId).filter(Boolean)), [usersList]);
  const unlinkedEmployees = employeeOptions.filter((e) => !linked.has(e.id));

  // Roles this caller may hand out: only a Super Admin may create or manage a Super Admin.
  const assignableRoles = ALL_ROLES.filter((r) => isSuperAdmin || r !== SUPER_ADMIN);
  const canAct = (u: AdminUser) => canManage && (isSuperAdmin || u.role !== SUPER_ADMIN);
  const isSelf = (u: AdminUser) => u.id === currentUser?.id || u.email === currentUser?.email;

  const done = (title: string, message: string) => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.users.all });
    addToast({ title, message, type: 'success' });
    setPending(null);
    setPassword('');
    setNextRole('');
    setFormError(null);
  };
  const failed = (title: string) => (err: Error) => {
    setFormError(err.message);
    addToast({ title, message: err.message || 'The server refused the change.', type: 'error' });
  };

  const roleMutation = useMutation({
    mutationFn: ({ user, role }: { user: AdminUser; role: UserRole }) => userAdmin.update(user.id, { role }),
    onSuccess: (_d, { user, role }) => done('Role changed', `${user.name} is now ${role} and has been signed out of every device.`),
    onError: failed('Role not changed'),
  });
  const passwordMutation = useMutation({
    mutationFn: ({ user, pw }: { user: AdminUser; pw: string }) => userAdmin.resetPassword(user.id, pw),
    onSuccess: (_d, { user }) => done('Password reset', `Give ${user.name} the new password yourself — no email is sent. They must change it at their next sign-in.`),
    onError: failed('Password not reset'),
  });
  const activeMutation = useMutation({
    mutationFn: ({ user, active }: { user: AdminUser; active: boolean }) =>
      active ? userAdmin.update(user.id, { isActive: true }).then(() => undefined) : userAdmin.deactivate(user.id),
    onSuccess: (_d, { user, active }) =>
      done(active ? 'Account reactivated' : 'Account deactivated', active ? `${user.name} can sign in again.` : `${user.name} can no longer sign in and every session was ended.`),
    onError: (err: Error, { active }) => {
      setPending(null);
      addToast({ title: active ? 'Account not reactivated' : 'Account not deactivated', message: err.message, type: 'error' });
    },
  });
  const createMutation = useMutation({
    mutationFn: async () => {
      if (!newUser.employeeId || !newUser.role) throw new Error('Choose the employee and a role.');
      // The picker rows carry no email; the record is read for it.
      const employee = await employeeService.getEmployeeById(newUser.employeeId);
      if (!employee?.email) throw new Error('That employee record has no email address to sign in with.');
      if (employee.status === 'Separated') throw new Error(`${employee.fullName} is Separated; a login cannot be created.`);
      return userAdmin.create({
        name: employee.fullName || `${employee.firstName} ${employee.lastName}`,
        email: employee.email,
        password: newUser.password,
        role: newUser.role,
        employeeId: employee.id,
        title: employee.designation || undefined,
        department: employee.departmentName || undefined,
      });
    },
    onSuccess: (u) => {
      setProvisioning(false);
      setNewUser({ employeeId: '', role: '', password: '' });
      done('Login created', `${u.name} can sign in as ${u.email} with the password you set, and must change it at first sign-in.`);
    },
    onError: failed('Login not created'),
  });

  const columns: ColumnDef<AdminUser>[] = [
    {
      id: 'name',
      header: 'User Profile',
      accessorKey: 'name',
      sortable: true,
      cell: ({ row }) => (
        <div className="flex items-center gap-2.5">
          <Avatar employeeId={row.employeeId ?? undefined} hasPhoto={row.hasPhoto} name={row.name} size="sm" className="h-8 w-8 rounded-full border" />
          <div>
            <p className="font-extrabold text-foreground">{row.name}{isSelf(row) && <span className="ml-1.5 text-[10px] font-semibold text-muted-foreground">(you)</span>}</p>
            <p className="text-[11px] text-muted-foreground">{row.title || 'No title recorded'}</p>
          </div>
        </div>
      ),
    },
    {
      id: 'email',
      header: 'Email Address',
      accessorKey: 'email',
      sortable: true,
      cell: ({ value }) => <span className="font-mono text-[11px] text-muted-foreground whitespace-nowrap">{value}</span>,
    },
    {
      id: 'role',
      header: 'Assigned Role',
      accessorKey: 'role',
      sortable: true,
      filterable: true,
      filterType: 'select',
      filterOptions: ALL_ROLES.map((r) => ({ label: r, value: r })),
      cell: ({ value }) => <Badge variant={getRoleMetaData(value).badgeVariant}>{value}</Badge>,
    },
    {
      id: 'department',
      header: 'Department',
      accessorKey: 'department',
      sortable: true,
      filterable: true,
      cell: ({ value }) => <span className="font-medium text-foreground">{value || '—'}</span>,
    },
    {
      id: 'isActive',
      header: 'Status',
      accessorFn: (row) => (row.isActive ? 'Active' : 'Deactivated'),
      sortable: true,
      cell: ({ row }) => (
        <div className="flex flex-col items-start gap-1">
          <Badge variant={row.isActive ? 'success' : 'secondary'}>{row.isActive ? 'Active' : 'Deactivated'}</Badge>
          {row.isActive && row.mustChangePassword && <span className="text-[10px] text-muted-foreground">Must change password</span>}
        </div>
      ),
    },
    {
      id: 'lastLoginAt',
      header: 'Last sign-in',
      accessorKey: 'lastLoginAt',
      sortable: true,
      cell: ({ row }) => <span className="font-mono text-[11px] text-muted-foreground whitespace-nowrap">{lastSignIn(row.lastLoginAt)}</span>,
    },
    ...(canManage ? [{
      id: 'actions',
      header: 'Actions',
      align: 'right' as const,
      sortable: false,
      cell: ({ row }: { row: AdminUser }) => {
        if (!canAct(row)) {
          return <span className="text-[11px] text-muted-foreground" title="Only a Super Admin can manage a Super Admin account">Super Admin only</span>;
        }
        return (
          <div className="flex items-center justify-end gap-1.5">
            {!isSelf(row) && row.isActive && (
              <Button variant="outline" size="sm" className="h-7 text-[11px] gap-1" onClick={() => { setNextRole(row.role); setFormError(null); setPending({ kind: 'role', user: row }); }} aria-label={`Change role of ${row.name}`}>
                <ShieldCheck className="h-3 w-3" /> Role
              </Button>
            )}
            {row.isActive && (
              <Button variant="outline" size="sm" className="h-7 text-[11px] gap-1" onClick={() => { setPassword(''); setFormError(null); setPending({ kind: 'password', user: row }); }} aria-label={`Reset password of ${row.name}`}>
                <Key className="h-3 w-3" /> Reset
              </Button>
            )}
            {!isSelf(row) && (row.isActive ? (
              <Button variant="ghost" size="sm" className="h-7 text-[11px] gap-1 text-destructive hover:text-destructive" onClick={() => setPending({ kind: 'deactivate', user: row })} aria-label={`Deactivate ${row.name}`}>
                <UserX className="h-3 w-3" /> Deactivate
              </Button>
            ) : (
              <Button variant="ghost" size="sm" className="h-7 text-[11px] gap-1" onClick={() => setPending({ kind: 'reactivate', user: row })} aria-label={`Reactivate ${row.name}`}>
                <UserCheck className="h-3 w-3" /> Reactivate
              </Button>
            ))}
          </div>
        );
      },
    }] as ColumnDef<AdminUser>[] : []),
  ];

  const pwProblems = passwordProblems(password);
  const newPwProblems = passwordProblems(newUser.password);

  return (
    <div className="space-y-6">
      <DataLoadError show={usersFailed} what="The user directory" onRetry={() => { void refetchUsers(); }} />
      <Breadcrumbs items={[{ label: 'Administration', href: '/users' }, { label: 'Users' }]} />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-foreground flex items-center gap-2">
            <UserCog className="h-6 w-6 text-primary" />
            User Account Management
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Sign-in accounts, their roles and whether they can sign in. Role changes and deactivation sign the person out everywhere.
          </p>
        </div>

        {canManage && (
          <Button size="sm" className="gap-1.5" onClick={() => { setFormError(null); setProvisioning(true); }}>
            <Plus className="h-4 w-4" /> Create login
          </Button>
        )}
      </div>

      <EnterpriseDataTable
        data={usersList}
        columns={columns}
        loading={isLoading}
        title="Registered User Accounts"
        description={`${usersList.filter((u) => u.isActive).length} active of ${usersList.length} account${usersList.length === 1 ? '' : 's'}`}
        exportFileName="system_users_report"
        exportTitle="System User Accounts Audit"
        searchPlaceholder="Search by name, email, department..."
      />

      {/* Change role */}
      <Dialog
        isOpen={pending?.kind === 'role'}
        onClose={() => setPending(null)}
        title={pending ? `Change role — ${pending.user.name}` : 'Change role'}
        description="The new role applies at once; the person is signed out of every device."
        footer={
          <div className="flex justify-end gap-2 w-full">
            <Button variant="outline" size="sm" onClick={() => setPending(null)}>Cancel</Button>
            <Button
              size="sm"
              disabled={!nextRole || nextRole === pending?.user.role || roleMutation.isPending}
              onClick={() => pending && nextRole && roleMutation.mutate({ user: pending.user, role: nextRole })}
            >
              {roleMutation.isPending ? 'Saving…' : 'Change role'}
            </Button>
          </div>
        }
      >
        <Select
          id="user-role"
          label="Role"
          value={nextRole}
          onChange={(e) => setNextRole(e.target.value as UserRole)}
          options={assignableRoles.map((r) => ({ value: r, label: r }))}
          error={pending?.kind === 'role' ? formError ?? undefined : undefined}
        />
      </Dialog>

      {/* Reset password */}
      <Dialog
        isOpen={pending?.kind === 'password'}
        onClose={() => setPending(null)}
        title={pending ? `Reset password — ${pending.user.name}` : 'Reset password'}
        description="Set a temporary password and give it to the person yourself. No email is sent. Every session is ended and they must choose a new password at their next sign-in."
        footer={
          <div className="flex justify-end gap-2 w-full">
            <Button variant="outline" size="sm" onClick={() => setPending(null)}>Cancel</Button>
            <Button
              size="sm"
              disabled={pwProblems.length > 0 || passwordMutation.isPending}
              onClick={() => pending && passwordMutation.mutate({ user: pending.user, pw: password })}
            >
              {passwordMutation.isPending ? 'Resetting…' : 'Reset password'}
            </Button>
          </div>
        }
      >
        <Input
          id="user-temp-password"
          label="Temporary password"
          type="text"
          autoComplete="off"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          helperText={password && pwProblems.length ? `Needs ${pwProblems.join(', ')}.` : 'At least 8 characters with upper and lower case, a number and a special character.'}
          error={pending?.kind === 'password' ? formError ?? undefined : undefined}
        />
      </Dialog>

      {/* Create a login for an employee who has none */}
      <Dialog
        isOpen={provisioning}
        onClose={() => setProvisioning(false)}
        title="Create a login"
        description="For an employee who has no sign-in account yet. Their name and email come from the employee record."
        footer={
          <div className="flex justify-end gap-2 w-full">
            <Button variant="outline" size="sm" onClick={() => setProvisioning(false)}>Cancel</Button>
            <Button
              size="sm"
              disabled={!newUser.employeeId || !newUser.role || newPwProblems.length > 0 || createMutation.isPending}
              onClick={() => createMutation.mutate()}
            >
              {createMutation.isPending ? 'Creating…' : 'Create login'}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <Select
            id="new-user-employee"
            label="Employee *"
            value={newUser.employeeId}
            placeholder={unlinkedEmployees.length ? 'Select an employee…' : 'Every employee already has a login'}
            onChange={(e) => setNewUser((p) => ({ ...p, employeeId: e.target.value }))}
            options={unlinkedEmployees.map((e) => ({ value: e.id, label: `${e.name}${e.employeeCode ? ` (${e.employeeCode})` : ''}` }))}
          />
          <Select
            id="new-user-role"
            label="Role *"
            value={newUser.role}
            placeholder="Select a role…"
            onChange={(e) => setNewUser((p) => ({ ...p, role: e.target.value as UserRole }))}
            options={assignableRoles.map((r) => ({ value: r, label: r }))}
          />
          <Input
            id="new-user-password"
            label="Temporary password *"
            type="text"
            autoComplete="off"
            value={newUser.password}
            onChange={(e) => setNewUser((p) => ({ ...p, password: e.target.value }))}
            helperText={newUser.password && newPwProblems.length ? `Needs ${newPwProblems.join(', ')}.` : 'Give it to the person yourself; they must change it at first sign-in.'}
            error={provisioning ? formError ?? undefined : undefined}
          />
        </div>
      </Dialog>

      <ConfirmDialog
        isOpen={pending?.kind === 'deactivate' || pending?.kind === 'reactivate'}
        onClose={() => setPending(null)}
        onConfirm={() => { if (pending) activeMutation.mutate({ user: pending.user, active: pending.kind === 'reactivate' }); }}
        isLoading={activeMutation.isPending}
        variant={pending?.kind === 'deactivate' ? 'danger' : 'primary'}
        title={pending?.kind === 'deactivate' ? `Deactivate ${pending.user.name}?` : `Reactivate ${pending?.user.name ?? ''}?`}
        description={pending?.kind === 'deactivate'
          ? 'They will be signed out of every device and cannot sign in until an administrator reactivates the account. Their employee record is not changed.'
          : 'They will be able to sign in again with their current password. A login linked to a Separated employee cannot be reactivated.'}
        confirmText={pending?.kind === 'deactivate' ? 'Deactivate' : 'Reactivate'}
      />
    </div>
  );
};
