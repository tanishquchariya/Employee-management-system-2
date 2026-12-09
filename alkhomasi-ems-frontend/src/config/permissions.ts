// Centralized Role-Based Access Control (RBAC) Authorization Engine
// Single source of truth for all role definitions, permission keys, route guards, API authorization, and component visibility.

export type UserRole =
  | 'Super Admin'
  | 'HR Admin'
  | 'HR Executive'
  | 'Department Manager'
  | 'Payroll Manager'
  | 'Team Lead'
  | 'Project Manager'
  | 'Employee'
  | 'Guest';

export const ALL_ROLES: UserRole[] = [
  'Super Admin',
  'HR Admin',
  'HR Executive',
  'Department Manager',
  'Payroll Manager',
  'Team Lead',
  'Project Manager',
  'Employee',
  'Guest',
];

// Granular System Permission Keys
export const PERMISSIONS = {
  // Employee Directory
  EMPLOYEES_VIEW: 'employees.view',
  EMPLOYEES_CREATE: 'employees.create',
  EMPLOYEES_EDIT: 'employees.edit',
  EMPLOYEES_DELETE: 'employees.delete',
  EMPLOYEES_VIEW_SALARY: 'employees.view_salary',
  // Confines employee MUTATIONS to the holder's own department. Directory
  // reads stay organisation-wide. Mirrors the backend declaration; the two
  // must stay in step.
  EMPLOYEES_SCOPE_DEPT: 'employees.view_dept',
  // Full employee records; without it colleagues are a basic directory.
  EMPLOYEES_VIEW_FULL: 'employees.view_full',

  // Departments
  DEPARTMENTS_VIEW: 'departments.view',
  DEPARTMENTS_MANAGE: 'departments.manage',

  // Reports & Analytics
  REPORTS_VIEW: 'reports.view',

  // Attendance
  ATTENDANCE_VIEW: 'attendance.view',
  ATTENDANCE_VIEW_DEPT: 'attendance.view_dept',
  ATTENDANCE_CLOCK: 'attendance.clock',
  ATTENDANCE_MANAGE: 'attendance.manage',

  // Leave Management
  LEAVE_VIEW: 'leave.view',
  LEAVE_APPLY: 'leave.apply',
  LEAVE_APPROVE: 'leave.approve',
  LEAVE_APPROVE_DEPT: 'leave.approve_dept',

  // Payroll & Compensation
  PAYROLL_VIEW: 'payroll.view',
  PAYROLL_VIEW_OWN: 'payroll.view_own',
  PAYROLL_MANAGE: 'payroll.manage',
  // Full & Final settlement: HR prepares, finance approves and pays; both read.
  FNF_VIEW: 'fnf.view',
  FNF_PREPARE: 'fnf.prepare',
  FNF_APPROVE: 'fnf.approve',

  // Performance & OKRs
  PERFORMANCE_VIEW: 'performance.view',
  PERFORMANCE_VIEW_OWN: 'performance.view_own',
  PERFORMANCE_MANAGE: 'performance.manage',
  PERFORMANCE_MANAGE_DEPT: 'performance.manage_dept',

  // Governance & System Settings
  ROLES_VIEW: 'roles.view',
  ROLES_MANAGE: 'roles.manage',
  SETTINGS_MANAGE: 'settings.manage',

  /*
   * Mirrors src/config/permissions.js on the backend. The audit trail had no
   * permission of its own, so reading the activity log required `roles.manage`
   * or `settings.manage` — the right to rewrite the permission matrix or
   * reconfigure the organisation. Export is separate from view because an
   * export leaves the system.
   */
  AUDIT_VIEW: 'audit.view',
  AUDIT_EXPORT: 'audit.export',

  // Projects, clients and timesheets. Mirrors the backend; view_own and
  // view_dept narrow which projects, manage acts on the holder's own projects.
  CLIENTS_VIEW: 'clients.view',
  CLIENTS_MANAGE: 'clients.manage',
  PROJECTS_VIEW: 'projects.view',
  PROJECTS_VIEW_OWN: 'projects.view_own',
  PROJECTS_VIEW_DEPT: 'projects.view_dept',
  PROJECTS_MANAGE: 'projects.manage',
  PROJECTS_MANAGE_ALL: 'projects.manage_all',
  TIMESHEETS_SUBMIT: 'timesheets.submit',
  TIMESHEETS_APPROVE: 'timesheets.approve',

  // Invoicing (mirrors config/permissions.js)
  INVOICES_VIEW: 'invoices.view',
  INVOICES_VIEW_OWN: 'invoices.view_own',
  INVOICES_DRAFT: 'invoices.draft',
  INVOICES_APPROVE: 'invoices.approve',
  INVOICES_RECORD_PAYMENT: 'invoices.record_payment',
  INVOICES_MANAGE_REMINDERS: 'invoices.manage_reminders',
  CREDIT_NOTES_ISSUE: 'credit_notes.issue',

  // Dashboards
} as const;

export type PermissionKey = (typeof PERMISSIONS)[keyof typeof PERMISSIONS] | string;

export interface PermissionDefinition {
  key: string;
  name: string;
  category: 'Workforce' | 'Organization' | 'Attendance' | 'Leave' | 'Payroll' | 'Performance' | 'Governance' | 'Projects' | 'Billing' | 'Dashboards';
  description: string;
}

// Canonical Permission Catalog (used by Settings, Roles, and Permissions UI)
/*
 * The six `dashboard.*` keys were removed from BOTH catalogues together.
 *
 * They gated nothing on the server — `GET /dashboard` has no permission
 * middleware — and existed only to pick which dashboard component rendered
 * here. Selection is driven by role now, in `DashboardPage`, which is what the
 * keys always encoded. See the matching note in the backend's permissions.js.
 */
export const PERMISSION_CATALOG: PermissionDefinition[] = [
  // Workforce
  { key: PERMISSIONS.EMPLOYEES_VIEW, name: 'View Employee Directory', category: 'Workforce', description: 'Access employee directory, list views, and profile details' },
  { key: PERMISSIONS.EMPLOYEES_CREATE, name: 'Create Employee Records', category: 'Workforce', description: 'Onboard new team members and create staff profiles' },
  { key: PERMISSIONS.EMPLOYEES_EDIT, name: 'Edit Employee Details', category: 'Workforce', description: 'Update personal details, job titles, and department assignments' },
  { key: PERMISSIONS.EMPLOYEES_DELETE, name: 'Delete Employee Records', category: 'Workforce', description: 'Terminate and remove employee records from system' },
  { key: PERMISSIONS.EMPLOYEES_VIEW_SALARY, name: 'View Compensation Data', category: 'Workforce', description: 'Access confidential base salary and bonus records' },
  { key: PERMISSIONS.EMPLOYEES_SCOPE_DEPT, name: 'Department-Scoped Employee Changes', category: 'Workforce', description: "Limits employee edits, removals and reporting-line access to the holder's own department" },
  { key: PERMISSIONS.EMPLOYEES_VIEW_FULL, name: 'View Full Employee Records', category: 'Workforce', description: 'See complete employee records organisation-wide; without it colleagues appear as a basic directory' },

  // Organization
  { key: PERMISSIONS.DEPARTMENTS_VIEW, name: 'View Department Directory', category: 'Organization', description: 'View department listings, hierarchies, and team headcounts' },
  { key: PERMISSIONS.DEPARTMENTS_MANAGE, name: 'Manage Departments', category: 'Organization', description: 'Create, edit, budget, and restructure department units' },
  { key: PERMISSIONS.REPORTS_VIEW, name: 'View Reports & Analytics', category: 'Organization', description: 'Open workforce reports, saved report templates and report schedules' },

  // Attendance
  { key: PERMISSIONS.ATTENDANCE_VIEW, name: 'View Global Attendance', category: 'Attendance', description: 'View company-wide time logs and attendance records' },
  { key: PERMISSIONS.ATTENDANCE_VIEW_DEPT, name: 'View Department Attendance', category: 'Attendance', description: 'View attendance logs for direct department/team members' },
  { key: PERMISSIONS.ATTENDANCE_CLOCK, name: 'Self Clock In/Out', category: 'Attendance', description: 'Record clock-in and clock-out time entries' },
  { key: PERMISSIONS.ATTENDANCE_MANAGE, name: 'Manage Attendance Logs', category: 'Attendance', description: 'Adjust time entries, approve shifts, and grant manual overrides' },

  // Leave
  { key: PERMISSIONS.LEAVE_VIEW, name: 'View Leave Records', category: 'Leave', description: 'View leave requests and holiday balance histories' },
  { key: PERMISSIONS.LEAVE_APPLY, name: 'Apply For Leave', category: 'Leave', description: 'Submit personal leave applications and time-off requests' },
  { key: PERMISSIONS.LEAVE_APPROVE, name: 'Approve Organization Leave', category: 'Leave', description: 'Authorize or reject organization-wide leave requests' },
  { key: PERMISSIONS.LEAVE_APPROVE_DEPT, name: 'Approve Department Leave', category: 'Leave', description: 'Authorize or reject leave requests for department members' },

  // Payroll
  { key: PERMISSIONS.PAYROLL_VIEW, name: 'View Global Payroll', category: 'Payroll', description: 'View company payroll registers, tax withholdings, and analytics' },
  { key: PERMISSIONS.PAYROLL_VIEW_OWN, name: 'View Personal Payslips', category: 'Payroll', description: 'Access and download personal monthly salary slips' },
  { key: PERMISSIONS.PAYROLL_MANAGE, name: 'Process Payroll Cycles', category: 'Payroll', description: 'Calculate, finalize, and disburse monthly payroll payments' },
  { key: PERMISSIONS.FNF_VIEW, name: 'View Full & Final Settlements', category: 'Payroll', description: 'Read Full & Final settlement statements and their approval trail' },
  { key: PERMISSIONS.FNF_PREPARE, name: 'Prepare Full & Final Settlements', category: 'Payroll', description: 'Create, edit and submit F&F statements; record waivers, forfeitures and hold releases' },
  { key: PERMISSIONS.FNF_APPROVE, name: 'Approve Full & Final Settlements', category: 'Payroll', description: 'Approve submitted F&F statements and mark them paid' },

  // Performance
  { key: PERMISSIONS.PERFORMANCE_VIEW, name: 'View Global Performance', category: 'Performance', description: 'Access company-wide OKRs, scorecards, and review cycles' },
  { key: PERMISSIONS.PERFORMANCE_VIEW_OWN, name: 'View Own Appraisals', category: 'Performance', description: 'Submit self-reviews and view individual performance goals' },
  { key: PERMISSIONS.PERFORMANCE_MANAGE, name: 'Manage Appraisal Cycles', category: 'Performance', description: 'Create review cycles, calibrate ratings, and promote staff' },
  { key: PERMISSIONS.PERFORMANCE_MANAGE_DEPT, name: 'Evaluate Team Performance', category: 'Performance', description: 'Conduct performance evaluations for direct team members' },

  // Governance
  { key: PERMISSIONS.ROLES_VIEW, name: 'View Roles & Security', category: 'Governance', description: 'View system user roles and security policy settings' },
  { key: PERMISSIONS.ROLES_MANAGE, name: 'Manage Roles & RBAC', category: 'Governance', description: 'Modify role permission matrices and assign user roles' },
  { key: PERMISSIONS.SETTINGS_MANAGE, name: 'Manage System Settings', category: 'Governance', description: 'Configure organization parameters, themes, and system rules' },
  { key: PERMISSIONS.AUDIT_VIEW, name: 'View Activity & Audit Trail', category: 'Governance', description: 'Read the user activity log and audit trail, including security events' },
  { key: PERMISSIONS.AUDIT_EXPORT, name: 'Export Audit Trail', category: 'Governance', description: 'Download audit trail records out of the system as CSV' },

  // Projects
  { key: PERMISSIONS.CLIENTS_VIEW, name: 'View Clients', category: 'Projects', description: 'Read client records: billing address, GSTIN, currency and payment terms' },
  { key: PERMISSIONS.CLIENTS_MANAGE, name: 'Manage Clients', category: 'Projects', description: 'Create and edit clients and mark them active or inactive' },
  { key: PERMISSIONS.PROJECTS_VIEW, name: 'View All Projects', category: 'Projects', description: 'Read every project, its team, milestones and hours' },
  { key: PERMISSIONS.PROJECTS_VIEW_OWN, name: 'View Own Projects', category: 'Projects', description: 'Read the projects the holder is assigned to' },
  { key: PERMISSIONS.PROJECTS_VIEW_DEPT, name: 'View Department Projects', category: 'Projects', description: "Read projects owned by or staffed from the holder's department" },
  { key: PERMISSIONS.PROJECTS_MANAGE, name: 'Manage Own Projects', category: 'Projects', description: 'Create projects and manage the team, milestones and status of projects the holder manages' },
  { key: PERMISSIONS.PROJECTS_MANAGE_ALL, name: 'Manage All Projects', category: 'Projects', description: 'Manage every project, including choosing its project manager' },
  { key: PERMISSIONS.TIMESHEETS_SUBMIT, name: 'Submit Timesheets', category: 'Projects', description: 'Record and submit weekly hours on assigned projects' },
  { key: PERMISSIONS.TIMESHEETS_APPROVE, name: 'Approve Timesheets', category: 'Projects', description: 'Approve, reject and reopen hours on projects the holder manages' },

  // Billing
  { key: PERMISSIONS.INVOICES_VIEW, name: 'View All Invoices', category: 'Billing', description: 'Read every invoice, credit note, payment and the receivables ageing' },
  { key: PERMISSIONS.INVOICES_VIEW_OWN, name: 'View Own Project Invoices', category: 'Billing', description: 'Read invoices of the projects the holder manages' },
  { key: PERMISSIONS.INVOICES_DRAFT, name: 'Draft Invoices', category: 'Billing', description: 'Draft invoices from approved hours, completed milestones, retainers and manual lines, and submit them for approval' },
  { key: PERMISSIONS.INVOICES_APPROVE, name: 'Approve & Issue Invoices', category: 'Billing', description: 'Approve and issue invoices and credit notes drafted by someone else, and record exchange rates' },
  { key: PERMISSIONS.INVOICES_RECORD_PAYMENT, name: 'Record Invoice Payments', category: 'Billing', description: 'Record payments received and TDS deducted by clients' },
  { key: PERMISSIONS.INVOICES_MANAGE_REMINDERS, name: 'Manage Payment Reminders', category: 'Billing', description: 'Pause and resume an invoice\'s payment reminders and send one now' },
  { key: PERMISSIONS.CREDIT_NOTES_ISSUE, name: 'Raise Credit Notes', category: 'Billing', description: 'Raise full or partial credit notes against issued invoices' },

  // Dashboards
];

// Baseline Permission Matrix Mapping
export const DEFAULT_ROLE_PERMISSIONS: Record<UserRole, string[]> = {
  'Super Admin': [
    PERMISSIONS.EMPLOYEES_VIEW,
    PERMISSIONS.EMPLOYEES_CREATE,
    PERMISSIONS.EMPLOYEES_EDIT,
    PERMISSIONS.EMPLOYEES_DELETE,
    PERMISSIONS.EMPLOYEES_VIEW_SALARY,
    PERMISSIONS.EMPLOYEES_VIEW_FULL,
    PERMISSIONS.REPORTS_VIEW,
    PERMISSIONS.DEPARTMENTS_VIEW,
    PERMISSIONS.DEPARTMENTS_MANAGE,
    PERMISSIONS.ATTENDANCE_VIEW,
    PERMISSIONS.ATTENDANCE_VIEW_DEPT,
    PERMISSIONS.ATTENDANCE_CLOCK,
    PERMISSIONS.ATTENDANCE_MANAGE,
    PERMISSIONS.LEAVE_VIEW,
    PERMISSIONS.LEAVE_APPLY,
    PERMISSIONS.LEAVE_APPROVE,
    PERMISSIONS.LEAVE_APPROVE_DEPT,
    PERMISSIONS.PAYROLL_VIEW,
    PERMISSIONS.PAYROLL_VIEW_OWN,
    PERMISSIONS.PAYROLL_MANAGE,
    PERMISSIONS.FNF_VIEW,
    PERMISSIONS.FNF_PREPARE,
    PERMISSIONS.FNF_APPROVE,
    PERMISSIONS.PERFORMANCE_VIEW,
    PERMISSIONS.PERFORMANCE_VIEW_OWN,
    PERMISSIONS.PERFORMANCE_MANAGE,
    PERMISSIONS.PERFORMANCE_MANAGE_DEPT,
    PERMISSIONS.ROLES_VIEW,
    PERMISSIONS.ROLES_MANAGE,
    PERMISSIONS.SETTINGS_MANAGE,
    PERMISSIONS.AUDIT_VIEW,
    PERMISSIONS.AUDIT_EXPORT,
    PERMISSIONS.CLIENTS_VIEW,
    PERMISSIONS.CLIENTS_MANAGE,
    PERMISSIONS.PROJECTS_VIEW,
    PERMISSIONS.PROJECTS_VIEW_OWN,
    PERMISSIONS.PROJECTS_MANAGE,
    PERMISSIONS.PROJECTS_MANAGE_ALL,
    PERMISSIONS.TIMESHEETS_SUBMIT,
    PERMISSIONS.TIMESHEETS_APPROVE,
    PERMISSIONS.INVOICES_VIEW,
    PERMISSIONS.INVOICES_VIEW_OWN,
    PERMISSIONS.INVOICES_DRAFT,
    PERMISSIONS.INVOICES_APPROVE,
    PERMISSIONS.INVOICES_RECORD_PAYMENT,
    PERMISSIONS.INVOICES_MANAGE_REMINDERS,
    PERMISSIONS.CREDIT_NOTES_ISSUE,
  ],

  'HR Admin': [
    PERMISSIONS.EMPLOYEES_VIEW,
    PERMISSIONS.EMPLOYEES_CREATE,
    PERMISSIONS.EMPLOYEES_EDIT,
    PERMISSIONS.EMPLOYEES_VIEW_SALARY,
    PERMISSIONS.EMPLOYEES_VIEW_FULL,
    PERMISSIONS.REPORTS_VIEW,
    PERMISSIONS.DEPARTMENTS_VIEW,
    PERMISSIONS.DEPARTMENTS_MANAGE,
    PERMISSIONS.ATTENDANCE_VIEW,
    PERMISSIONS.ATTENDANCE_CLOCK,
    PERMISSIONS.ATTENDANCE_MANAGE,
    PERMISSIONS.LEAVE_VIEW,
    PERMISSIONS.LEAVE_APPLY,
    PERMISSIONS.LEAVE_APPROVE,
    PERMISSIONS.LEAVE_APPROVE_DEPT,
    PERMISSIONS.PAYROLL_VIEW,
    PERMISSIONS.FNF_VIEW,
    PERMISSIONS.FNF_PREPARE,
    PERMISSIONS.PERFORMANCE_VIEW,
    PERMISSIONS.PERFORMANCE_MANAGE,
    PERMISSIONS.PERFORMANCE_MANAGE_DEPT,
    PERMISSIONS.ROLES_VIEW,
    // HR Admin reads and exports the trail: it holds the broadest
    // employee-data access in the system and the trail is how that access gets
    // reviewed. Read access is not write access — the AuditLog model refuses
    // every update and delete path. Mirrors config/permissions.js.
    PERMISSIONS.AUDIT_VIEW,
    PERMISSIONS.AUDIT_EXPORT,
    PERMISSIONS.CLIENTS_VIEW,
    PERMISSIONS.CLIENTS_MANAGE,
    PERMISSIONS.PROJECTS_VIEW,
    PERMISSIONS.PROJECTS_VIEW_OWN,
    PERMISSIONS.PROJECTS_MANAGE_ALL,
    PERMISSIONS.TIMESHEETS_SUBMIT,
    PERMISSIONS.TIMESHEETS_APPROVE,
    PERMISSIONS.INVOICES_VIEW,
  ],

  'HR Executive': [
    PERMISSIONS.EMPLOYEES_VIEW,
    PERMISSIONS.EMPLOYEES_CREATE,
    PERMISSIONS.EMPLOYEES_EDIT,
    PERMISSIONS.EMPLOYEES_VIEW_FULL,
    PERMISSIONS.REPORTS_VIEW,
    PERMISSIONS.DEPARTMENTS_VIEW,
    PERMISSIONS.ATTENDANCE_VIEW,
    PERMISSIONS.ATTENDANCE_CLOCK,
    PERMISSIONS.ATTENDANCE_MANAGE,
    PERMISSIONS.LEAVE_VIEW,
    PERMISSIONS.LEAVE_APPLY,
    PERMISSIONS.LEAVE_APPROVE,
    PERMISSIONS.PERFORMANCE_VIEW,
    PERMISSIONS.PROJECTS_VIEW_OWN,
    PERMISSIONS.TIMESHEETS_SUBMIT,
  ],

  'Department Manager': [
    PERMISSIONS.EMPLOYEES_VIEW,
    PERMISSIONS.EMPLOYEES_SCOPE_DEPT,
    PERMISSIONS.REPORTS_VIEW,
    PERMISSIONS.DEPARTMENTS_VIEW,
    PERMISSIONS.ATTENDANCE_VIEW_DEPT,
    PERMISSIONS.ATTENDANCE_CLOCK,
    PERMISSIONS.LEAVE_VIEW,
    PERMISSIONS.LEAVE_APPLY,
    PERMISSIONS.LEAVE_APPROVE_DEPT,
    // Appraisals for their own department only: no global performance.view.
    PERMISSIONS.PERFORMANCE_MANAGE_DEPT,
    PERMISSIONS.PROJECTS_VIEW_OWN,
    PERMISSIONS.PROJECTS_VIEW_DEPT,
    PERMISSIONS.TIMESHEETS_SUBMIT,
  ],

  'Payroll Manager': [
    PERMISSIONS.EMPLOYEES_VIEW,
    PERMISSIONS.EMPLOYEES_VIEW_SALARY,
    PERMISSIONS.EMPLOYEES_VIEW_FULL,
    PERMISSIONS.REPORTS_VIEW,
    PERMISSIONS.DEPARTMENTS_VIEW,
    PERMISSIONS.ATTENDANCE_CLOCK,
    PERMISSIONS.LEAVE_APPLY,
    PERMISSIONS.PAYROLL_VIEW,
    PERMISSIONS.PAYROLL_VIEW_OWN,
    PERMISSIONS.PAYROLL_MANAGE,
    PERMISSIONS.FNF_VIEW,
    PERMISSIONS.FNF_APPROVE,
    PERMISSIONS.CLIENTS_VIEW,
    PERMISSIONS.CLIENTS_MANAGE,
    PERMISSIONS.PROJECTS_VIEW,
    PERMISSIONS.TIMESHEETS_SUBMIT,
    PERMISSIONS.INVOICES_VIEW,
    PERMISSIONS.INVOICES_DRAFT,
    PERMISSIONS.INVOICES_APPROVE,
    PERMISSIONS.INVOICES_RECORD_PAYMENT,
    PERMISSIONS.INVOICES_MANAGE_REMINDERS,
    PERMISSIONS.CREDIT_NOTES_ISSUE,
  ],

  'Team Lead': [
    PERMISSIONS.EMPLOYEES_VIEW,
    PERMISSIONS.EMPLOYEES_SCOPE_DEPT,
    PERMISSIONS.REPORTS_VIEW,
    PERMISSIONS.DEPARTMENTS_VIEW,
    PERMISSIONS.ATTENDANCE_VIEW_DEPT,
    PERMISSIONS.ATTENDANCE_CLOCK,
    PERMISSIONS.LEAVE_VIEW,
    PERMISSIONS.LEAVE_APPLY,
    PERMISSIONS.LEAVE_APPROVE_DEPT,
    PERMISSIONS.PERFORMANCE_VIEW_OWN,
    PERMISSIONS.PERFORMANCE_MANAGE_DEPT,
    PERMISSIONS.PROJECTS_VIEW_OWN,
    PERMISSIONS.PROJECTS_VIEW_DEPT,
    PERMISSIONS.TIMESHEETS_SUBMIT,
  ],

  // Runs the projects they manage: team, milestones, status and hour approval.
  'Project Manager': [
    PERMISSIONS.EMPLOYEES_VIEW,
    PERMISSIONS.DEPARTMENTS_VIEW,
    PERMISSIONS.ATTENDANCE_CLOCK,
    PERMISSIONS.LEAVE_VIEW,
    PERMISSIONS.LEAVE_APPLY,
    PERMISSIONS.PAYROLL_VIEW_OWN,
    PERMISSIONS.PERFORMANCE_VIEW_OWN,
    PERMISSIONS.CLIENTS_VIEW,
    PERMISSIONS.PROJECTS_VIEW,
    PERMISSIONS.PROJECTS_VIEW_OWN,
    PERMISSIONS.PROJECTS_MANAGE,
    PERMISSIONS.TIMESHEETS_SUBMIT,
    PERMISSIONS.TIMESHEETS_APPROVE,
    PERMISSIONS.INVOICES_VIEW_OWN,
    PERMISSIONS.INVOICES_DRAFT,
  ],

  Employee: [
    PERMISSIONS.EMPLOYEES_VIEW,
    PERMISSIONS.DEPARTMENTS_VIEW,
    PERMISSIONS.ATTENDANCE_CLOCK,
    PERMISSIONS.LEAVE_VIEW,
    PERMISSIONS.LEAVE_APPLY,
    PERMISSIONS.PAYROLL_VIEW_OWN,
    PERMISSIONS.PERFORMANCE_VIEW_OWN,
    PERMISSIONS.PROJECTS_VIEW_OWN,
    PERMISSIONS.TIMESHEETS_SUBMIT,
  ],

  // External read-only role: no employee directory (names, DOB, phone).
  Guest: [
    PERMISSIONS.DEPARTMENTS_VIEW,
  ],
};

// Route Authorization Requirements Map
export const ROUTE_PERMISSIONS: Record<string, string[]> = {
  '/': [],
  '/dashboard': [],
  '/employees': [PERMISSIONS.EMPLOYEES_VIEW],
  '/departments': [PERMISSIONS.DEPARTMENTS_VIEW],
  '/designations': [PERMISSIONS.EMPLOYEES_VIEW],
  '/employees/designations': [PERMISSIONS.EMPLOYEES_VIEW],
  '/attendance': [PERMISSIONS.ATTENDANCE_VIEW, PERMISSIONS.ATTENDANCE_VIEW_DEPT, PERMISSIONS.ATTENDANCE_CLOCK],
  '/leave': [PERMISSIONS.LEAVE_VIEW, PERMISSIONS.LEAVE_APPLY],
  '/payroll': [PERMISSIONS.PAYROLL_VIEW, PERMISSIONS.PAYROLL_VIEW_OWN, PERMISSIONS.PAYROLL_MANAGE],
  // Exact entry, so the /payroll prefix rule does not apply to it.
  '/payroll/fnf': [PERMISSIONS.FNF_VIEW],
  // Exact entries first in meaning: the /projects prefix covers /projects/:id only.
  '/projects/clients': [PERMISSIONS.CLIENTS_VIEW, PERMISSIONS.CLIENTS_MANAGE],
  '/projects/timesheets': [PERMISSIONS.TIMESHEETS_SUBMIT],
  '/projects/approvals': [PERMISSIONS.TIMESHEETS_APPROVE],
  '/projects': [
    PERMISSIONS.PROJECTS_VIEW,
    PERMISSIONS.PROJECTS_VIEW_OWN,
    PERMISSIONS.PROJECTS_VIEW_DEPT,
    PERMISSIONS.PROJECTS_MANAGE,
    PERMISSIONS.PROJECTS_MANAGE_ALL,
  ],
  // Billing: the list, detail and receivables read with either view scope; the wizard needs draft.
  '/billing/invoices/new': [PERMISSIONS.INVOICES_DRAFT],
  '/billing/invoices': [PERMISSIONS.INVOICES_VIEW, PERMISSIONS.INVOICES_VIEW_OWN],
  '/billing/credit-notes': [PERMISSIONS.INVOICES_VIEW, PERMISSIONS.INVOICES_VIEW_OWN],
  '/billing/receivables': [PERMISSIONS.INVOICES_VIEW, PERMISSIONS.INVOICES_VIEW_OWN],
  '/performance': [PERMISSIONS.PERFORMANCE_VIEW, PERMISSIONS.PERFORMANCE_VIEW_OWN, PERMISSIONS.PERFORMANCE_MANAGE, PERMISSIONS.PERFORMANCE_MANAGE_DEPT],
  /*
   * READ on performance.view; the create/edit/delete controls inside the page
   * require performance.manage. The route used to demand PERFORMANCE_MANAGE
   * while the nav asked only for PERFORMANCE_VIEW, so HR Executive and
   * Department Manager were shown the link and redirected to /403 — for a page
   * GET /performance/cycles serves them.
   */
  '/appraisals/cycles': [
    PERMISSIONS.PERFORMANCE_VIEW,
    PERMISSIONS.PERFORMANCE_VIEW_OWN,
    PERMISSIONS.PERFORMANCE_MANAGE_DEPT,
  ],
  // Department-scoped reviewers (performance.manage_dept) open both for their own department.
  '/appraisals/reviews': [PERMISSIONS.PERFORMANCE_VIEW, PERMISSIONS.PERFORMANCE_MANAGE_DEPT],
  '/appraisals/reports': [PERMISSIONS.PERFORMANCE_VIEW, PERMISSIONS.PERFORMANCE_MANAGE_DEPT],
  '/trainees/registration': [PERMISSIONS.EMPLOYEES_VIEW_FULL, PERMISSIONS.EMPLOYEES_EDIT, PERMISSIONS.EMPLOYEES_CREATE],
  '/trainees/batches': [PERMISSIONS.EMPLOYEES_VIEW_FULL, PERMISSIONS.EMPLOYEES_EDIT, PERMISSIONS.EMPLOYEES_CREATE],
  '/certificates/templates': [PERMISSIONS.EMPLOYEES_VIEW],
  // Issuing needs employees.edit or .create (POST /certificates/issue); viewers were shown a form that 403s.
  '/certificates/generate': [PERMISSIONS.EMPLOYEES_EDIT, PERMISSIONS.EMPLOYEES_CREATE],
  '/certificates/history': [PERMISSIONS.EMPLOYEES_VIEW],
  '/reports': [PERMISSIONS.REPORTS_VIEW],
  '/users': [PERMISSIONS.ROLES_VIEW, PERMISSIONS.ROLES_MANAGE],
  '/roles': [PERMISSIONS.ROLES_VIEW, PERMISSIONS.ROLES_MANAGE],
  '/permissions': [PERMISSIONS.ROLES_VIEW, PERMISSIONS.ROLES_MANAGE],
  '/roles/permissions': [PERMISSIONS.ROLES_VIEW, PERMISSIONS.ROLES_MANAGE],
  '/audit-logs': [PERMISSIONS.AUDIT_VIEW],
  // Mirrors GET /dashboard/team: any department-level supervision permission.
  '/team': [PERMISSIONS.ATTENDANCE_VIEW_DEPT, PERMISSIONS.LEAVE_APPROVE_DEPT, PERMISSIONS.PERFORMANCE_MANAGE_DEPT],
  '/profile': [],
  '/settings': [PERMISSIONS.SETTINGS_MANAGE],
  '/notifications': [],
  '/design-system': [PERMISSIONS.ROLES_MANAGE, PERMISSIONS.SETTINGS_MANAGE],
  '/403': [],
  '/forbidden': [],
  '/loading': [],
};

// API Endpoint Permission Mapping
export const ENDPOINT_PERMISSIONS: Array<{
  method: string;
  pattern: RegExp;
  permission: string;
}> = [
  { method: 'POST', pattern: /^\/employees(\/.*)?$/, permission: PERMISSIONS.EMPLOYEES_CREATE },
  { method: 'PUT', pattern: /^\/employees\/.*$/, permission: PERMISSIONS.EMPLOYEES_EDIT },
  { method: 'DELETE', pattern: /^\/employees\/.*$/, permission: PERMISSIONS.EMPLOYEES_DELETE },
  { method: 'GET', pattern: /^\/employees\/.*\/salary$/, permission: PERMISSIONS.EMPLOYEES_VIEW_SALARY },
  { method: 'GET', pattern: /^\/employees(\/.*)?$/, permission: PERMISSIONS.EMPLOYEES_VIEW },

  { method: 'POST', pattern: /^\/departments(\/.*)?$/, permission: PERMISSIONS.DEPARTMENTS_MANAGE },
  { method: 'PUT', pattern: /^\/departments\/.*$/, permission: PERMISSIONS.DEPARTMENTS_MANAGE },
  { method: 'DELETE', pattern: /^\/departments\/.*$/, permission: PERMISSIONS.DEPARTMENTS_MANAGE },
  { method: 'GET', pattern: /^\/departments(\/.*)?$/, permission: PERMISSIONS.DEPARTMENTS_VIEW },

  { method: 'POST', pattern: /^\/attendance\/(clock-in|clock-out)$/, permission: PERMISSIONS.ATTENDANCE_CLOCK },
  { method: 'POST', pattern: /^\/attendance(\/.*)?$/, permission: PERMISSIONS.ATTENDANCE_MANAGE },
  { method: 'PUT', pattern: /^\/attendance\/.*$/, permission: PERMISSIONS.ATTENDANCE_MANAGE },

  { method: 'POST', pattern: /^\/leave$/, permission: PERMISSIONS.LEAVE_APPLY },
  { method: 'PUT', pattern: /^\/leave\/.*\/status$/, permission: PERMISSIONS.LEAVE_APPROVE },

  { method: 'POST', pattern: /^\/payroll\/process$/, permission: PERMISSIONS.PAYROLL_MANAGE },
  { method: 'PUT', pattern: /^\/payroll\/.*$/, permission: PERMISSIONS.PAYROLL_MANAGE },

  { method: 'POST', pattern: /^\/performance\/reviews$/, permission: PERMISSIONS.PERFORMANCE_MANAGE },
  { method: 'PUT', pattern: /^\/performance\/reviews\/.*$/, permission: PERMISSIONS.PERFORMANCE_MANAGE },

  { method: 'PUT', pattern: /^\/roles\/.*$/, permission: PERMISSIONS.ROLES_MANAGE },
  { method: 'GET', pattern: /^\/roles(\/.*)?$/, permission: PERMISSIONS.ROLES_VIEW },

  { method: 'PUT', pattern: /^\/settings(\/.*)?$/, permission: PERMISSIONS.SETTINGS_MANAGE },

  { method: 'GET', pattern: /^\/audit-logs(\/.*)?$/, permission: PERMISSIONS.AUDIT_VIEW },
];

export const RBAC_EVENT_NAME = 'workpulse-rbac-updated';

// Dynamic Storage & State Engine
/**
 * The part of the Redux store this module reads. Declared here rather than
 * imported, because the store itself imports this module.
 */
interface PermissionsStore {
  getState(): {
    auth?: { currentUser?: { role: string; permissions?: string[] } | null };
    permissions?: { rolePermissionsMatrix?: Record<UserRole, string[]> };
  };
  dispatch(action: { type: string; payload: unknown }): unknown;
}

let _store: PermissionsStore | null = null;

export function injectStore(storeInstance: PermissionsStore) {
  _store = storeInstance;
}

export function getRolePermissionsMatrix(): Record<UserRole, string[]> {
  if (_store) {
    try {
      const state = _store.getState();
      if (state?.permissions?.rolePermissionsMatrix) {
        return state.permissions.rolePermissionsMatrix;
      }
    } catch {
      // Fallback if store is not initialized yet
    }
  }
  return DEFAULT_ROLE_PERMISSIONS;
}

export function saveRolePermissionsMatrix(newMatrix: Record<UserRole, string[]>): Record<UserRole, string[]> {
  // Ensure Super Admin retains full permission set
  const sanitized: Record<UserRole, string[]> = {
    ...newMatrix,
    'Super Admin': [...DEFAULT_ROLE_PERMISSIONS['Super Admin']],
  };

  if (_store) {
    try {
      // Dynamically import or call setRolePermissionsMatrix action if available
      _store.dispatch({
        type: 'permissions/setRolePermissionsMatrix',
        payload: sanitized,
      });
    } catch (e) {
      console.error('Failed to dispatch setRolePermissionsMatrix to Redux:', e);
    }
  }

  return sanitized;
}

export function updateRolePermission(role: UserRole, permission: string, granted: boolean): Record<UserRole, string[]> {
  if (role === 'Super Admin') return getRolePermissionsMatrix();

  const currentMatrix = getRolePermissionsMatrix();
  const currentRolePerms = currentMatrix[role] || [];

  let updatedPerms: string[];
  if (granted) {
    updatedPerms = Array.from(new Set([...currentRolePerms, permission]));
  } else {
    updatedPerms = currentRolePerms.filter((p) => p !== permission);
  }

  const updatedMatrix = {
    ...currentMatrix,
    [role]: updatedPerms,
  };

  return saveRolePermissionsMatrix(updatedMatrix);
}

export function resetPermissionsToDefault(): Record<UserRole, string[]> {
  return saveRolePermissionsMatrix(DEFAULT_ROLE_PERMISSIONS);
}

// Unified Permission Evaluators
/**
 * The permission list to judge a user by, or `undefined` when it is not known.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * THE SERVER'S ANSWER, NOT A COPY OF THE DEFAULTS.
 *
 * Gating used to read `DEFAULT_ROLE_PERMISSIONS` — a copy of the matrix
 * compiled into the bundle — because nothing fetched the live one. After any
 * permission edit, every client except the one that saved went on gating by
 * the defaults while the API enforced the stored matrix, with no expiry.
 *
 * `user.permissions` is now resolved server-side per request. When it is
 * present it is the ONLY authority. When it is absent the answer is "unknown",
 * and callers must fail closed rather than fall back — falling back is the
 * defect.
 * ─────────────────────────────────────────────────────────────────────────
 */
export function effectivePermissions(user?: { role?: string; permissions?: string[] } | null): string[] | undefined {
  if (!user) return undefined;
  return Array.isArray(user.permissions) ? user.permissions : undefined;
}

export function hasPermission(
  userRole: UserRole | string | undefined | null,
  permission: string,
  matrix?: Record<UserRole, string[]>,
  /*
   * When supplied, this is what the server said THIS user holds and it wins
   * outright. The `matrix` argument stays for the RBAC editing screens, which
   * legitimately reason about roles other than the signed-in one.
   */
  granted?: string[]
): boolean {
  if (!userRole) return false;
  const role = userRole as UserRole;
  if (role === 'Super Admin') return true;

  if (granted) return granted.includes(permission);

  const activeMatrix = matrix || getRolePermissionsMatrix();
  const permissions = activeMatrix[role] || [];
  return permissions.includes(permission);
}

export function hasAllPermissions(
  userRole: UserRole | string | undefined | null,
  permissions: string[],
  matrix?: Record<UserRole, string[]>,
  granted?: string[]
): boolean {
  if (!userRole) return false;
  return permissions.every((perm) => hasPermission(userRole, perm, matrix, granted));
}

export function hasAnyPermission(
  userRole: UserRole | string | undefined | null,
  permissions: string[],
  matrix?: Record<UserRole, string[]>,
  granted?: string[]
): boolean {
  if (!userRole) return false;
  return permissions.some((perm) => hasPermission(userRole, perm, matrix, granted));
}

export function canAccessRoute(
  userRole: UserRole | string | undefined | null,
  routePath: string,
  matrix?: Record<UserRole, string[]>,
  granted?: string[]
): boolean {
  if (!userRole) return false;
  const role = userRole as UserRole;
  if (role === 'Super Admin') return true;

  const cleanPath = routePath.split('?')[0].replace(/\/$/, '') || '/';

  let requiredPerms = ROUTE_PERMISSIONS[cleanPath];
  if (!requiredPerms) {
    const matchingKey = Object.keys(ROUTE_PERMISSIONS).find(
      (key) => key !== '/' && cleanPath.startsWith(key)
    );
    if (matchingKey) {
      requiredPerms = ROUTE_PERMISSIONS[matchingKey];
    }
  }

  if (!requiredPerms || requiredPerms.length === 0) return true;

  return requiredPerms.some((perm) => hasPermission(role, perm, matrix, granted));
}

export function canAccessApiEndpoint(
  userRole: UserRole | string | undefined | null,
  method: string,
  path: string,
  matrix?: Record<UserRole, string[]>
): boolean {
  if (!userRole) return false;
  const role = userRole as UserRole;
  if (role === 'Super Admin') return true;

  const cleanPath = path.split('?')[0];
  const matchedRule = ENDPOINT_PERMISSIONS.find(
    (rule) => rule.method.toUpperCase() === method.toUpperCase() && rule.pattern.test(cleanPath)
  );

  if (!matchedRule) return true; // Unrestricted endpoint

  return hasPermission(role, matchedRule.permission, matrix);
}

export function checkApiPermission(
  userRole: UserRole | string | undefined | null,
  permissionOrMethod: string,
  path?: string,
  matrix?: Record<UserRole, string[]>
): void {
  let isAuthorized = false;

  if (path) {
    isAuthorized = canAccessApiEndpoint(userRole, permissionOrMethod, path, matrix);
  } else {
    isAuthorized = hasPermission(userRole, permissionOrMethod, matrix);
  }

  if (!isAuthorized) {
    const roleName = userRole || 'Anonymous';
    throw new Error(`Forbidden (403): User role '${roleName}' is not authorized to perform this operation.`);
  }
}

export function assertServicePermission(permissionKey: string, actionName?: string): void {
  if (typeof window === 'undefined') return;

  if (_store) {
    try {
      const state = _store.getState();
      const currentUser = state?.auth?.currentUser;
      const matrix = state?.permissions?.rolePermissionsMatrix;

      if (!currentUser) {
        throw new Error('Unauthorized (401): Authentication required to perform service operation.');
      }

      if (currentUser.role === 'Super Admin') return;

      /*
       * The server's answer for THIS user, when it is known. Falling back to
       * the compiled-in matrix is what let this guard disagree with the API.
       */
      const isAuthorized = hasPermission(
        currentUser.role,
        permissionKey,
        matrix,
        effectivePermissions(currentUser)
      );
      if (!isAuthorized) {
        const msg = `Forbidden (403): Role '${currentUser.role}' lacks '${permissionKey}' permission${
          actionName ? ` required to ${actionName}` : ''
        }.`;
        console.warn(`[Service RBAC Guard] Unauthorized operation blocked: ${msg}`);
        throw new Error(msg);
      }
    } catch (e) {
      /*
       * THIS USED TO SWALLOW EVERYTHING ELSE AND RETURN AS IF AUTHORISED.
       *
       * Only Forbidden/Unauthorized were re-thrown; any other error raised
       * inside the try — a malformed store, a throw from the evaluator — was
       * caught and discarded, and the caller carried on as though the check had
       * passed. A guard that fails open reports a safety it does not provide.
       *
       * Everything is re-thrown now. The backend remains the real gate either
       * way; this one exists so a user is not walked into a 403, and it can
       * only do that job if it is loud when it cannot do it at all.
       */
      throw e;
    }
  }
}

/**
 * True when the signed-in user holds ANY of the keys, by the same rule as
 * assertServicePermission. For skipping a call the API would refuse with 403,
 * so a page load does not produce a refused request. Never a security check.
 */
export function holdsAnyServicePermission(permissionKeys: string[]): boolean {
  if (typeof window === 'undefined' || !_store) return true;
  const state = _store.getState();
  const currentUser = state?.auth?.currentUser;
  // Not known yet: ask, and let the API answer (callers keep their 403 handling).
  if (!currentUser) return true;
  if (currentUser.role === 'Super Admin') return true;
  const matrix = state?.permissions?.rolePermissionsMatrix;
  return permissionKeys.some((key) => hasPermission(currentUser.role, key, matrix, effectivePermissions(currentUser)));
}

/** Passes when ANY key is held, mirroring the API's requireAnyPermission routes. */
export function assertAnyServicePermission(permissionKeys: string[], actionName?: string): void {
  let lastError: unknown;
  for (const key of permissionKeys) {
    try {
      assertServicePermission(key, actionName);
      return;
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}

export function getRolePermissions(
  userRole: UserRole | string | undefined | null,
  matrix?: Record<UserRole, string[]>
): string[] {
  if (!userRole) return [];
  const activeMatrix = matrix || getRolePermissionsMatrix();
  return activeMatrix[userRole as UserRole] || [];
}

export function getRoleMetaData(role: UserRole) {
  const meta: Record<UserRole, { label: string; badgeVariant: 'default' | 'secondary' | 'outline' | 'warning' | 'destructive'; description: string }> = {
    'Super Admin': {
      label: 'Super Admin',
      badgeVariant: 'destructive',
      description: 'Full system administration & governance privileges',
    },
    'HR Admin': {
      label: 'HR Admin',
      badgeVariant: 'default',
      description: 'Full HR lifecycle, headcount & department management',
    },
    'HR Executive': {
      label: 'HR Executive',
      badgeVariant: 'secondary',
      description: 'Day-to-day employee records, leave & attendance operations',
    },
    'Department Manager': {
      label: 'Dept Manager',
      badgeVariant: 'outline',
      description: 'Departmental leadership, budget & team performance',
    },
    'Payroll Manager': {
      label: 'Payroll Manager',
      badgeVariant: 'warning',
      description: 'Compensation disbursal, tax withholding & salary records',
    },
    'Team Lead': {
      label: 'Team Lead',
      badgeVariant: 'outline',
      description: 'Direct team supervision, attendance & task appraisals',
    },
    'Project Manager': {
      label: 'Project Manager',
      badgeVariant: 'secondary',
      description: 'Client projects, team allocation & timesheet approval',
    },
    Employee: {
      label: 'Employee',
      badgeVariant: 'secondary',
      description: 'Self-service clocking, leave requests & payslip viewing',
    },
    Guest: {
      label: 'Guest',
      badgeVariant: 'outline',
      description: 'Restricted read-only preview mode',
    },
  };
  return meta[role] || meta.Employee;
}

// Legacy Alias for backward compatibility
export const ROLE_PERMISSIONS = DEFAULT_ROLE_PERMISSIONS;
