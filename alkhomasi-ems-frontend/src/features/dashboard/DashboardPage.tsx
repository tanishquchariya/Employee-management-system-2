import React from 'react';
import { useAuth } from '../../context/AuthContext';
import type { UserRole } from '../../config/permissions';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { SuperAdminDashboard } from './components/SuperAdminDashboard';
import { PayrollDashboard } from './components/PayrollDashboard';
import { GuestDashboard } from './components/GuestDashboard';
import { HRAdminDashboard } from './components/HRAdminDashboard';
import { ManagerDashboard } from './components/ManagerDashboard';
import { EmployeeDashboard } from './components/EmployeeDashboard';
import { ProjectManagerDashboard } from './components/ProjectManagerDashboard';

/**
 * Which dashboard a role sees.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * DRIVEN BY ROLE, BECAUSE IT WAS NEVER A PERMISSION.
 *
 * This branched on `dashboard.exec`, `dashboard.hr`, `dashboard.payroll`,
 * `dashboard.dept` and `dashboard.guest` — six keys that appeared NOWHERE in
 * the backend outside its catalogue file. `GET /dashboard` has no permission
 * middleware; the module decides what to put in the payload using real
 * permissions (`payroll.view`, `performance.view`, `departments.view`, …).
 *
 * So the six existed only to choose a component, and an administrator could
 * grant or revoke one and change nothing about what anyone could reach. They
 * are removed from both catalogues; this table is what they encoded.
 *
 * Every dashboard component still gates its own contents on real permissions —
 * `SuperAdminDashboard` and `PayrollDashboard` both check `payroll.view` before
 * enabling their payroll queries — so picking a layout by role grants nothing.
 * The layout is presentation; the data is still earned.
 *
 * A role with no entry falls to the self-service dashboard, which asks for
 * nothing beyond the caller's own record.
 * ─────────────────────────────────────────────────────────────────────────
 */
const DASHBOARD_BY_ROLE: Partial<Record<UserRole, React.ComponentType>> = {
  'Super Admin': SuperAdminDashboard,
  'HR Admin': HRAdminDashboard,
  'HR Executive': HRAdminDashboard,
  'Payroll Manager': PayrollDashboard,
  'Department Manager': ManagerDashboard,
  'Team Lead': ManagerDashboard,
  'Project Manager': ProjectManagerDashboard,
  Employee: EmployeeDashboard,
  Guest: GuestDashboard,
};

export const DashboardPage: React.FC = () => {
  const { currentUser } = useAuth();
  const Dashboard = DASHBOARD_BY_ROLE[currentUser?.role as UserRole] ?? EmployeeDashboard;

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: 'Dashboard' }]} />
      <Dashboard />
    </div>
  );
};
