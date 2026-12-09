import React from 'react';
import {
  LayoutDashboard,
  Users,
  UserCheck,
  Building2,
  Briefcase,
  Clock,
  CalendarDays,
  CreditCard,
  Target,
  FileCheck2,
  FolderKanban,
  Handshake,
  Timer,
  ClipboardCheck,
  ReceiptIndianRupee,
  FileMinus,
  HandCoins,
  RefreshCw,
  BarChart3,
  GraduationCap,
  UserPlus,
  Layers,
  Award,
  FileCode,
  Sparkles,
  History,
  ShieldCheck,
  UserCog,
  Shield,
  Lock,
  FileText,
  Settings,
  User,
} from 'lucide-react';
import { UserRole, PERMISSIONS, canAccessRoute, hasPermission } from './permissions';
import { envConfig } from './env.config';

export interface NavSubItem {
  id: string;
  name: string;
  path: string;
  icon?: React.ComponentType<{ className?: string }>;
  badge?: string;
  permission?: string;
  /*
   * ANY of these keys admits the item. Added because several nav entries were
   * gated on ONE key while the endpoint behind them accepted a set — so HR
   * Admin could read payroll and saw no Payroll link, Team Lead could read the
   * appraisal cycles and saw no Appraisals group, and four roles could read
   * reports and saw no Reports link. A single key cannot express "or".
   */
  anyPermission?: string[];
}

export interface NavItem {
  id: string;
  name: string;
  path?: string;
  icon: React.ComponentType<{ className?: string }>;
  permission?: string;
  /** ANY of these admits the item — see NavSubItem.anyPermission. */
  anyPermission?: string[];
  badge?: string;
  badgeVariant?: 'default' | 'secondary' | 'destructive' | 'outline' | 'warning';
  description?: string;
  /**
   * Only shown where the matching route exists.
   *
   * The Design System gallery is registered in App.tsx behind
   * `envConfig.showDemoCredentials`, but this menu linked to it
   * unconditionally, so in a normal build the sidebar offered a link that
   * could only land on the 404 page.
   */
  devOnly?: boolean;
  children?: NavSubItem[];
}

export interface NavGroup {
  id: string;
  title: string;
  items: NavItem[];
}

export const ENTERPRISE_NAV_STRUCTURE: NavItem[] = [
  {
    id: 'dashboard',
    name: 'Dashboard',
    path: '/',
    icon: LayoutDashboard,
    description: 'Enterprise command & analytics overview',
  },
  {
    id: 'employees',
    name: 'Employees',
    icon: Users,
    /*
     * NO GROUP-LEVEL GATE, deliberately. Each child carries its own, and the
     * filter already drops a group whose children all fail — so the group's
     * visibility is derived from its contents rather than asserted twice.
     *
     * Gated on `employees.view`, this group was dropped whole BEFORE its
     * children were considered, which hid Departments from Guest — who holds
     * `departments.view`, and for whom GET /departments returns 200. The route
     * admitted a direct URL; only the link was missing.
     */
    description: 'Workforce directory, departments & designations',
    children: [
      {
        id: 'employees_all',
        name: 'All Employees',
        path: '/employees',
        icon: UserCheck,
        permission: PERMISSIONS.EMPLOYEES_VIEW,
      },
      {
        id: 'employees_departments',
        name: 'Departments',
        path: '/departments',
        icon: Building2,
        permission: PERMISSIONS.DEPARTMENTS_VIEW,
      },
      {
        id: 'employees_designations',
        name: 'Designations',
        path: '/designations',
        icon: Briefcase,
        permission: PERMISSIONS.EMPLOYEES_VIEW,
      },
    ],
  },
  {
    id: 'attendance',
    name: 'Attendance',
    path: '/attendance',
    icon: Clock,
    permission: PERMISSIONS.ATTENDANCE_CLOCK,
    description: 'Clock in/out, timecards & attendance logs',
  },
  {
    id: 'leave',
    name: 'Leave Management',
    path: '/leave',
    icon: CalendarDays,
    /* GET /leave accepts leave.view OR leave.apply. Gated on leave.view
     * alone, this hid Leave Management from Payroll Manager, who can apply. */
    anyPermission: [PERMISSIONS.LEAVE_VIEW, PERMISSIONS.LEAVE_APPLY],
    description: 'Time off requests, approvals & leave balances',
  },
  {
    id: 'payroll',
    name: 'Payroll',
    icon: CreditCard,
    /* No group-level gate: each child carries its own (see Employees). */
    description: 'Salary disbursal, payslips, compensation & Full and Final settlements',
    children: [
      {
        id: 'payroll_monthly',
        name: 'Monthly Payroll',
        path: '/payroll',
        icon: CreditCard,
        /* GET /payroll accepts payroll.view OR payroll.view_own. Gated on
         * view_own alone, this hid Payroll from HR Admin, who holds view. */
        anyPermission: [PERMISSIONS.PAYROLL_VIEW, PERMISSIONS.PAYROLL_VIEW_OWN],
      },
      {
        id: 'payroll_fnf',
        name: 'Full & Final',
        path: '/payroll/fnf',
        icon: FileCheck2,
        permission: PERMISSIONS.FNF_VIEW,
      },
    ],
  },
  {
    id: 'projects',
    name: 'Projects',
    icon: FolderKanban,
    /* No group-level gate: each child carries its own (see Employees). */
    description: 'Client projects, clients, timesheets & approvals',
    children: [
      {
        id: 'projects_list',
        name: 'Projects',
        path: '/projects',
        icon: FolderKanban,
        anyPermission: [
          PERMISSIONS.PROJECTS_VIEW,
          PERMISSIONS.PROJECTS_VIEW_OWN,
          PERMISSIONS.PROJECTS_VIEW_DEPT,
          PERMISSIONS.PROJECTS_MANAGE,
          PERMISSIONS.PROJECTS_MANAGE_ALL,
        ],
      },
      {
        id: 'projects_clients',
        name: 'Clients',
        path: '/projects/clients',
        icon: Handshake,
        anyPermission: [PERMISSIONS.CLIENTS_VIEW, PERMISSIONS.CLIENTS_MANAGE],
      },
      {
        id: 'projects_timesheet',
        name: 'My Timesheet',
        path: '/projects/timesheets',
        icon: Timer,
        permission: PERMISSIONS.TIMESHEETS_SUBMIT,
      },
      {
        id: 'projects_approvals',
        name: 'Timesheet Approvals',
        path: '/projects/approvals',
        icon: ClipboardCheck,
        permission: PERMISSIONS.TIMESHEETS_APPROVE,
      },
    ],
  },
  {
    id: 'billing',
    name: 'Billing',
    icon: ReceiptIndianRupee,
    /* No group-level gate: each child carries its own (see Employees). */
    description: 'Invoices, credit notes, payments & receivables',
    children: [
      {
        id: 'billing_invoices',
        name: 'Invoices',
        path: '/billing/invoices',
        icon: ReceiptIndianRupee,
        anyPermission: [PERMISSIONS.INVOICES_VIEW, PERMISSIONS.INVOICES_VIEW_OWN],
      },
      {
        id: 'billing_credit_notes',
        name: 'Credit Notes',
        path: '/billing/credit-notes',
        icon: FileMinus,
        anyPermission: [PERMISSIONS.INVOICES_VIEW, PERMISSIONS.INVOICES_VIEW_OWN],
      },
      {
        id: 'billing_receivables',
        name: 'Receivables',
        path: '/billing/receivables',
        icon: HandCoins,
        anyPermission: [PERMISSIONS.INVOICES_VIEW, PERMISSIONS.INVOICES_VIEW_OWN],
      },
    ],
  },
  {
    id: 'performance',
    name: 'Performance & OKRs',
    path: '/performance',
    icon: Target,
    /* GET /performance/* accepts performance.view, view_own or manage_dept.
     * Gated on view_own alone, this hid the section from HR Admin, HR
     * Executive and Department Manager. */
    anyPermission: [
      PERMISSIONS.PERFORMANCE_VIEW,
      PERMISSIONS.PERFORMANCE_VIEW_OWN,
      PERMISSIONS.PERFORMANCE_MANAGE_DEPT,
    ],
    description: 'Goals, OKR tracking & performance reviews',
  },
  {
    id: 'appraisals',
    name: 'Appraisals',
    icon: FileCheck2,
    /* GET /performance/cycles and /reviews accept performance.view,
     * view_own or manage_dept. Gated on performance.view alone, the whole
     * group vanished for Team Lead, who holds the other two. */
    anyPermission: [
      PERMISSIONS.PERFORMANCE_VIEW,
      PERMISSIONS.PERFORMANCE_VIEW_OWN,
      PERMISSIONS.PERFORMANCE_MANAGE_DEPT,
    ],
    description: 'Evaluation cycles, performance reviews & reports',
    children: [
      {
        id: 'appraisals_cycles',
        name: 'Cycles',
        path: '/appraisals/cycles',
        icon: RefreshCw,
        anyPermission: [PERMISSIONS.PERFORMANCE_VIEW, PERMISSIONS.PERFORMANCE_MANAGE_DEPT],
      },
      {
        id: 'appraisals_reviews',
        name: 'Reviews',
        path: '/appraisals/reviews',
        icon: FileCheck2,
        anyPermission: [PERMISSIONS.PERFORMANCE_VIEW, PERMISSIONS.PERFORMANCE_MANAGE_DEPT],
      },
      {
        id: 'appraisals_reports',
        name: 'Reports',
        path: '/appraisals/reports',
        icon: BarChart3,
        anyPermission: [PERMISSIONS.PERFORMANCE_VIEW, PERMISSIONS.PERFORMANCE_MANAGE_DEPT],
      },
    ],
  },
  {
    id: 'trainees',
    name: 'Trainees',
    icon: GraduationCap,
    anyPermission: [PERMISSIONS.EMPLOYEES_VIEW_FULL, PERMISSIONS.EMPLOYEES_EDIT, PERMISSIONS.EMPLOYEES_CREATE],
    // Trainee records are HR data: the API serves them to full-record, edit or create holders.
    description: 'Intern registration & cohort batch training',
    children: [
      {
        id: 'trainees_registration',
        name: 'Registration',
        path: '/trainees/registration',
        icon: UserPlus,
        anyPermission: [PERMISSIONS.EMPLOYEES_VIEW_FULL, PERMISSIONS.EMPLOYEES_EDIT, PERMISSIONS.EMPLOYEES_CREATE],
      },
      {
        id: 'trainees_batches',
        name: 'Batches',
        path: '/trainees/batches',
        icon: Layers,
        anyPermission: [PERMISSIONS.EMPLOYEES_VIEW_FULL, PERMISSIONS.EMPLOYEES_EDIT, PERMISSIONS.EMPLOYEES_CREATE],
      },
    ],
  },
  {
    id: 'certificates',
    name: 'Certificates',
    icon: Award,
    permission: PERMISSIONS.EMPLOYEES_VIEW,
    description: 'Certificate templates, generation & verification logs',
    children: [
      {
        id: 'certificates_templates',
        name: 'Templates',
        path: '/certificates/templates',
        icon: FileCode,
        permission: PERMISSIONS.EMPLOYEES_VIEW,
      },
      {
        id: 'certificates_generate',
        name: 'Generate',
        path: '/certificates/generate',
        icon: Sparkles,
        anyPermission: [PERMISSIONS.EMPLOYEES_EDIT, PERMISSIONS.EMPLOYEES_CREATE],
      },
      {
        id: 'certificates_history',
        name: 'History',
        path: '/certificates/history',
        icon: History,
        permission: PERMISSIONS.EMPLOYEES_VIEW,
      },
    ],
  },
  {
    id: 'team',
    name: 'My Team',
    path: '/team',
    icon: UserCheck,
    anyPermission: [PERMISSIONS.ATTENDANCE_VIEW_DEPT, PERMISSIONS.LEAVE_APPROVE_DEPT, PERMISSIONS.PERFORMANCE_MANAGE_DEPT],
    description: 'Direct reports & department roster',
  },
  {
    id: 'reports',
    name: 'Reports & Analytics',
    path: '/reports',
    icon: BarChart3,
    /* Mirrors canViewReports on the API: reports.view. */
    anyPermission: [PERMISSIONS.REPORTS_VIEW],
    description: 'Executive analytics & workforce headcount reports',
  },
  {
    id: 'administration',
    name: 'Administration',
    icon: ShieldCheck,
    permission: PERMISSIONS.ROLES_VIEW,
    description: 'User access, system roles, permissions & security audits',
    children: [
      {
        id: 'admin_users',
        name: 'Users',
        path: '/users',
        icon: UserCog,
        permission: PERMISSIONS.ROLES_VIEW,
      },
      {
        id: 'admin_roles',
        name: 'Roles',
        path: '/roles',
        icon: Shield,
        permission: PERMISSIONS.ROLES_VIEW,
      },
      {
        id: 'admin_permissions',
        name: 'Permissions',
        path: '/permissions',
        icon: Lock,
        permission: PERMISSIONS.ROLES_VIEW,
      },
      {
        id: 'admin_audit_logs',
        name: 'Audit Logs',
        path: '/audit-logs',
        icon: FileText,
        permission: PERMISSIONS.AUDIT_VIEW,
      },
    ],
  },
  {
    id: 'settings',
    name: 'System Settings',
    path: '/settings',
    icon: Settings,
    permission: PERMISSIONS.SETTINGS_MANAGE,
    description: 'Enterprise platform configuration & security preferences',
  },
  {
    id: 'design_system',
    name: 'Design System',
    path: '/design-system',
    icon: Sparkles,
    permission: PERMISSIONS.SETTINGS_MANAGE,
    description: 'UI component library & design tokens',
    devOnly: true,
  },
  {
    id: 'profile',
    name: 'Profile',
    path: '/profile',
    icon: User,
    description: 'Personal account profile & credentials',
  },
];

/**
 * @param granted the permissions the SERVER said this user holds. Threaded
 *   through every check below: without it these fell back to
 *   `getRolePermissionsMatrix()`, so the sidebar was rendered from the
 *   compiled-in defaults no matter what the stored matrix said.
 */
export function getDynamicNavigation(
  role: UserRole | string | undefined | null,
  granted?: string[]
): NavGroup[] {
  const userRole = (role || 'Employee') as UserRole;
  const allows = (item: { permission?: string; anyPermission?: string[] }) => {
    if (item.anyPermission?.length) {
      return item.anyPermission.some((key) => hasPermission(userRole, key, undefined, granted));
    }
    if (item.permission) return hasPermission(userRole, item.permission, undefined, granted);
    return true;
  };

  // Filter top-level items and sub-items based on RBAC permissions
  const filteredItems = ENTERPRISE_NAV_STRUCTURE.map((item) => {
    // Development-only surfaces are not routed in a normal build.
    if (item.devOnly && !envConfig.showDemoCredentials) {
      return null;
    }

    // Top-level permission check
    if (!allows(item)) {
      return null;
    }

    // Top-level item with sub-children
    if (item.children && item.children.length > 0) {
      const allowedChildren = item.children.filter((child) => {
        if (child.permission || child.anyPermission?.length) return allows(child);
        return canAccessRoute(userRole, child.path, undefined, granted);
      });

      if (allowedChildren.length === 0) return null;

      return {
        ...item,
        children: allowedChildren,
      };
    }

    // Top-level item without children (Direct route like Dashboard, Attendance, Profile)
    if (item.path) {
      if (!canAccessRoute(userRole, item.path, undefined, granted)) {
        return null;
      }
      return item;
    }

    return null;
  }).filter((item): item is NavItem => item !== null);

  return [
    {
      id: 'main_enterprise_nav',
      title: 'ENTERPRISE WORKFLOW',
      items: filteredItems,
    },
  ];
}

