/**
 * Server-side RBAC catalogue.
 *
 * This is the authoritative copy. The frontend keeps a mirror of the permission
 * KEYS purely for rendering (hiding buttons a user cannot use), but every
 * enforcement decision is made here, against the role stored in the signed JWT.
 */

export const ROLES = {
  SUPER_ADMIN: 'Super Admin',
  HR_ADMIN: 'HR Admin',
  HR_EXECUTIVE: 'HR Executive',
  DEPARTMENT_MANAGER: 'Department Manager',
  PAYROLL_MANAGER: 'Payroll Manager',
  TEAM_LEAD: 'Team Lead',
  PROJECT_MANAGER: 'Project Manager',
  EMPLOYEE: 'Employee',
  GUEST: 'Guest',
};

export const ALL_ROLES = Object.values(ROLES);

export const PERMISSIONS = {
  EMPLOYEES_VIEW: 'employees.view',
  EMPLOYEES_CREATE: 'employees.create',
  EMPLOYEES_EDIT: 'employees.edit',
  EMPLOYEES_DELETE: 'employees.delete',
  EMPLOYEES_VIEW_SALARY: 'employees.view_salary',
  // Confines employee MUTATIONS to the holder's own department. Directory reads
  // stay organisation-wide (basic fields only, see EMPLOYEES_VIEW_FULL). This exists as
  // an explicit permission rather than being inferred from other domains'
  // department permissions: roles are editable at runtime, so an inferred rule
  // would let an administrator granting an unrelated permission silently widen
  // who can modify employee records.
  EMPLOYEES_SCOPE_DEPT: 'employees.view_dept',
  // Full employee records (personal, contact, performance, documents). Without
  // it a caller sees colleagues as a basic directory only; self, the manager
  // chain and the department head are entitled by relationship instead.
  EMPLOYEES_VIEW_FULL: 'employees.view_full',

  DEPARTMENTS_VIEW: 'departments.view',
  DEPARTMENTS_MANAGE: 'departments.manage',

  // Reporting and analytics bundles, saved and scheduled reports.
  REPORTS_VIEW: 'reports.view',

  ATTENDANCE_VIEW: 'attendance.view',
  ATTENDANCE_VIEW_DEPT: 'attendance.view_dept',
  ATTENDANCE_CLOCK: 'attendance.clock',
  ATTENDANCE_MANAGE: 'attendance.manage',

  // "May read leave records, SUBJECT TO SCOPE" — not "may read all leave".
  // Every role including Employee holds this, because it is what permits
  // reading one's own records. Organisation-wide leave reads require
  // LEAVE_APPROVE; department-wide reads require LEAVE_APPROVE_DEPT. Treating
  // this key as an org-wide grant is the defect that let any employee read a
  // colleague's leave request and its stated reason.
  LEAVE_VIEW: 'leave.view',
  LEAVE_APPLY: 'leave.apply',
  LEAVE_APPROVE: 'leave.approve',
  LEAVE_APPROVE_DEPT: 'leave.approve_dept',

  PAYROLL_VIEW: 'payroll.view',
  PAYROLL_VIEW_OWN: 'payroll.view_own',
  PAYROLL_MANAGE: 'payroll.manage',
  // Full & Final settlement: HR prepares, finance approves and pays; both read.
  FNF_VIEW: 'fnf.view',
  FNF_PREPARE: 'fnf.prepare',
  FNF_APPROVE: 'fnf.approve',

  PERFORMANCE_VIEW: 'performance.view',
  PERFORMANCE_VIEW_OWN: 'performance.view_own',
  PERFORMANCE_MANAGE: 'performance.manage',
  PERFORMANCE_MANAGE_DEPT: 'performance.manage_dept',

  ROLES_VIEW: 'roles.view',
  ROLES_MANAGE: 'roles.manage',
  SETTINGS_MANAGE: 'settings.manage',

  /*
   * The audit trail has its own permissions rather than borrowing
   * `roles.manage` / `settings.manage`.
   *
   * Those two are held only by Super Admin, so reading the activity log
   * required the right to REWRITE the permission matrix. That is the wrong
   * shape twice over: it means nobody can be given read access to the trail
   * without also being given the power to change who can do anything, and it
   * means the org cannot separate reading the log from exporting it.
   *
   * Export is separate from view because an export leaves the system: the rows
   * stop being subject to the application's access control the moment the CSV
   * lands in someone's downloads folder.
   */
  AUDIT_VIEW: 'audit.view',
  AUDIT_EXPORT: 'audit.export',

  /*
   * Projects, clients and timesheets. `projects.view` reads every project;
   * `view_own` only those the caller is assigned to; `view_dept` those staffed
   * from (or owned by) the caller's department. `manage` acts on projects the
   * caller manages; `manage_all` on every project.
   */
  CLIENTS_VIEW: 'clients.view',
  CLIENTS_MANAGE: 'clients.manage',
  PROJECTS_VIEW: 'projects.view',
  PROJECTS_VIEW_OWN: 'projects.view_own',
  PROJECTS_VIEW_DEPT: 'projects.view_dept',
  PROJECTS_MANAGE: 'projects.manage',
  PROJECTS_MANAGE_ALL: 'projects.manage_all',
  TIMESHEETS_SUBMIT: 'timesheets.submit',
  // Approve hours on projects the caller manages (any project with projects.manage_all).
  TIMESHEETS_APPROVE: 'timesheets.approve',

  /*
   * Invoicing. `view` reads every invoice; `view_own` those of projects the
   * holder manages. Drafting follows the same scope. Approve, issue, payments
   * and credit notes are finance; nobody approves or issues their own draft.
   */
  INVOICES_VIEW: 'invoices.view',
  INVOICES_VIEW_OWN: 'invoices.view_own',
  INVOICES_DRAFT: 'invoices.draft',
  INVOICES_APPROVE: 'invoices.approve',
  INVOICES_RECORD_PAYMENT: 'invoices.record_payment',
  // Pause, resume and send payment reminders now.
  INVOICES_MANAGE_REMINDERS: 'invoices.manage_reminders',
  CREDIT_NOTES_ISSUE: 'credit_notes.issue',
};

/*
 * ─────────────────────────────────────────────────────────────────────────
 * THE SIX `dashboard.*` KEYS ARE GONE, AND THEY NEVER GATED ANYTHING.
 *
 * `dashboard.exec`, `.hr`, `.payroll`, `.dept`, `.personal` and `.guest` were
 * referenced NOWHERE in `src/` outside this file — verified by resolving the
 * constant names, not the string values. `GET /dashboard`, `/dashboard/team`
 * and `/dashboard/search` carried no permission middleware at all; the module's
 * internal branching keys on real permissions (`payroll.view`,
 * `performance.view`, `departments.view`, …).
 *
 * All they did was pick which dashboard COMPONENT the frontend rendered — a
 * presentation switch wearing permission clothing. An administrator could grant
 * or revoke one and change nothing about what anyone could reach, which is the
 * same class of defect as a setting that configures nothing.
 *
 * Dashboard selection is now driven by role, which is what it always meant.
 * No stored role may carry these keys: `PUT /roles/:name/permissions` refuses
 * an entire request containing a key outside the catalogue (`db:setup`
 * reports any such key it finds on a stored role).
 * ─────────────────────────────────────────────────────────────────────────
 */
export const ALL_PERMISSION_KEYS = Object.values(PERMISSIONS);

export const PERMISSION_CATALOG = [
  { key: PERMISSIONS.EMPLOYEES_VIEW, name: 'View Employee Directory', category: 'Workforce', description: 'Access employee directory, list views, and profile details' },
  { key: PERMISSIONS.EMPLOYEES_CREATE, name: 'Create Employee Records', category: 'Workforce', description: 'Onboard new team members and create staff profiles' },
  { key: PERMISSIONS.EMPLOYEES_EDIT, name: 'Edit Employee Details', category: 'Workforce', description: 'Update personal details, job titles, and department assignments' },
  { key: PERMISSIONS.EMPLOYEES_DELETE, name: 'Delete Employee Records', category: 'Workforce', description: 'Terminate and remove employee records from system' },
  { key: PERMISSIONS.EMPLOYEES_VIEW_SALARY, name: 'View Compensation Data', category: 'Workforce', description: 'Access confidential base salary and bonus records' },
  { key: PERMISSIONS.EMPLOYEES_SCOPE_DEPT, name: 'Department-Scoped Employee Changes', category: 'Workforce', description: 'Limits employee edits, removals and reporting-line access to the holder\'s own department' },
  { key: PERMISSIONS.EMPLOYEES_VIEW_FULL, name: 'View Full Employee Records', category: 'Workforce', description: 'See complete employee records organisation-wide; without it colleagues appear as a basic directory' },

  { key: PERMISSIONS.DEPARTMENTS_VIEW, name: 'View Department Directory', category: 'Organization', description: 'View department listings, hierarchies, and team headcounts' },
  { key: PERMISSIONS.DEPARTMENTS_MANAGE, name: 'Manage Departments', category: 'Organization', description: 'Create, edit, budget, and restructure department units' },
  { key: PERMISSIONS.REPORTS_VIEW, name: 'View Reports & Analytics', category: 'Organization', description: 'Open workforce reports, saved report templates and report schedules' },

  { key: PERMISSIONS.ATTENDANCE_VIEW, name: 'View Global Attendance', category: 'Attendance', description: 'View company-wide time logs and attendance records' },
  { key: PERMISSIONS.ATTENDANCE_VIEW_DEPT, name: 'View Department Attendance', category: 'Attendance', description: 'View attendance logs for direct department/team members' },
  { key: PERMISSIONS.ATTENDANCE_CLOCK, name: 'Self Clock In/Out', category: 'Attendance', description: 'Record clock-in and clock-out time entries' },
  { key: PERMISSIONS.ATTENDANCE_MANAGE, name: 'Manage Attendance Logs', category: 'Attendance', description: 'Adjust time entries, approve shifts, and grant manual overrides' },

  { key: PERMISSIONS.LEAVE_VIEW, name: 'View Leave Records', category: 'Leave', description: 'View leave requests and holiday balance histories' },
  { key: PERMISSIONS.LEAVE_APPLY, name: 'Apply For Leave', category: 'Leave', description: 'Submit personal leave applications and time-off requests' },
  { key: PERMISSIONS.LEAVE_APPROVE, name: 'Approve Organization Leave', category: 'Leave', description: 'Authorize or reject organization-wide leave requests' },
  { key: PERMISSIONS.LEAVE_APPROVE_DEPT, name: 'Approve Department Leave', category: 'Leave', description: 'Authorize or reject leave requests for department members' },

  { key: PERMISSIONS.PAYROLL_VIEW, name: 'View Global Payroll', category: 'Payroll', description: 'View company payroll registers, tax withholdings, and analytics' },
  { key: PERMISSIONS.PAYROLL_VIEW_OWN, name: 'View Personal Payslips', category: 'Payroll', description: 'Access and download personal monthly salary slips' },
  { key: PERMISSIONS.PAYROLL_MANAGE, name: 'Process Payroll Cycles', category: 'Payroll', description: 'Calculate, finalize, and disburse monthly payroll payments' },
  { key: PERMISSIONS.FNF_VIEW, name: 'View Full & Final Settlements', category: 'Payroll', description: 'Read Full & Final settlement statements and their approval trail' },
  { key: PERMISSIONS.FNF_PREPARE, name: 'Prepare Full & Final Settlements', category: 'Payroll', description: 'Create, edit and submit F&F statements; record waivers, forfeitures and hold releases' },
  { key: PERMISSIONS.FNF_APPROVE, name: 'Approve Full & Final Settlements', category: 'Payroll', description: 'Approve submitted F&F statements and mark them paid' },

  { key: PERMISSIONS.PERFORMANCE_VIEW, name: 'View Global Performance', category: 'Performance', description: 'Access company-wide OKRs, scorecards, and review cycles' },
  { key: PERMISSIONS.PERFORMANCE_VIEW_OWN, name: 'View Own Appraisals', category: 'Performance', description: 'Submit self-reviews and view individual performance goals' },
  { key: PERMISSIONS.PERFORMANCE_MANAGE, name: 'Manage Appraisal Cycles', category: 'Performance', description: 'Create review cycles, calibrate ratings, and promote staff' },
  { key: PERMISSIONS.PERFORMANCE_MANAGE_DEPT, name: 'Evaluate Team Performance', category: 'Performance', description: 'Conduct performance evaluations for direct team members' },

  { key: PERMISSIONS.ROLES_VIEW, name: 'View Roles & Security', category: 'Governance', description: 'View system user roles and security policy settings' },
  { key: PERMISSIONS.ROLES_MANAGE, name: 'Manage Roles & RBAC', category: 'Governance', description: 'Modify role permission matrices and assign user roles' },
  { key: PERMISSIONS.SETTINGS_MANAGE, name: 'Manage System Settings', category: 'Governance', description: 'Configure organization parameters, themes, and system rules' },
  { key: PERMISSIONS.AUDIT_VIEW, name: 'View Activity & Audit Trail', category: 'Governance', description: 'Read the user activity log and audit trail, including security events' },
  { key: PERMISSIONS.AUDIT_EXPORT, name: 'Export Audit Trail', category: 'Governance', description: 'Download audit trail records out of the system as CSV' },

  { key: PERMISSIONS.CLIENTS_VIEW, name: 'View Clients', category: 'Projects', description: 'Read client records: billing address, GSTIN, currency and payment terms' },
  { key: PERMISSIONS.CLIENTS_MANAGE, name: 'Manage Clients', category: 'Projects', description: 'Create and edit clients and mark them active or inactive' },
  { key: PERMISSIONS.PROJECTS_VIEW, name: 'View All Projects', category: 'Projects', description: 'Read every project, its team, milestones and hours' },
  { key: PERMISSIONS.PROJECTS_VIEW_OWN, name: 'View Own Projects', category: 'Projects', description: 'Read the projects the holder is assigned to' },
  { key: PERMISSIONS.PROJECTS_VIEW_DEPT, name: 'View Department Projects', category: 'Projects', description: 'Read projects owned by or staffed from the holder\'s department' },
  { key: PERMISSIONS.PROJECTS_MANAGE, name: 'Manage Own Projects', category: 'Projects', description: 'Create projects and manage the team, milestones and status of projects the holder manages' },
  { key: PERMISSIONS.PROJECTS_MANAGE_ALL, name: 'Manage All Projects', category: 'Projects', description: 'Manage every project, including choosing its project manager' },
  { key: PERMISSIONS.TIMESHEETS_SUBMIT, name: 'Submit Timesheets', category: 'Projects', description: 'Record and submit weekly hours on assigned projects' },
  { key: PERMISSIONS.TIMESHEETS_APPROVE, name: 'Approve Timesheets', category: 'Projects', description: 'Approve, reject and reopen hours on projects the holder manages' },

  { key: PERMISSIONS.INVOICES_VIEW, name: 'View All Invoices', category: 'Billing', description: 'Read every invoice, credit note, payment and the receivables ageing' },
  { key: PERMISSIONS.INVOICES_VIEW_OWN, name: 'View Own Project Invoices', category: 'Billing', description: 'Read invoices of the projects the holder manages' },
  { key: PERMISSIONS.INVOICES_DRAFT, name: 'Draft Invoices', category: 'Billing', description: 'Draft invoices from approved hours, completed milestones, retainers and manual lines, and submit them for approval' },
  { key: PERMISSIONS.INVOICES_APPROVE, name: 'Approve & Issue Invoices', category: 'Billing', description: 'Approve and issue invoices and credit notes drafted by someone else, and record exchange rates' },
  { key: PERMISSIONS.INVOICES_RECORD_PAYMENT, name: 'Record Invoice Payments', category: 'Billing', description: 'Record payments received and TDS deducted by clients' },
  { key: PERMISSIONS.INVOICES_MANAGE_REMINDERS, name: 'Manage Payment Reminders', category: 'Billing', description: 'Pause and resume an invoice\'s payment reminders and send one now' },
  { key: PERMISSIONS.CREDIT_NOTES_ISSUE, name: 'Raise Credit Notes', category: 'Billing', description: 'Raise full or partial credit notes against issued invoices' },

];

export const DEFAULT_ROLE_PERMISSIONS = {
  [ROLES.SUPER_ADMIN]: [
    PERMISSIONS.EMPLOYEES_VIEW, PERMISSIONS.EMPLOYEES_CREATE, PERMISSIONS.EMPLOYEES_EDIT,
    PERMISSIONS.EMPLOYEES_DELETE, PERMISSIONS.EMPLOYEES_VIEW_SALARY, PERMISSIONS.EMPLOYEES_VIEW_FULL,
    PERMISSIONS.DEPARTMENTS_VIEW, PERMISSIONS.DEPARTMENTS_MANAGE, PERMISSIONS.REPORTS_VIEW,
    PERMISSIONS.ATTENDANCE_VIEW, PERMISSIONS.ATTENDANCE_VIEW_DEPT, PERMISSIONS.ATTENDANCE_CLOCK, PERMISSIONS.ATTENDANCE_MANAGE,
    PERMISSIONS.LEAVE_VIEW, PERMISSIONS.LEAVE_APPLY, PERMISSIONS.LEAVE_APPROVE, PERMISSIONS.LEAVE_APPROVE_DEPT,
    PERMISSIONS.PAYROLL_VIEW, PERMISSIONS.PAYROLL_VIEW_OWN, PERMISSIONS.PAYROLL_MANAGE,
    PERMISSIONS.FNF_VIEW, PERMISSIONS.FNF_PREPARE, PERMISSIONS.FNF_APPROVE,
    PERMISSIONS.PERFORMANCE_VIEW, PERMISSIONS.PERFORMANCE_VIEW_OWN, PERMISSIONS.PERFORMANCE_MANAGE, PERMISSIONS.PERFORMANCE_MANAGE_DEPT,
    PERMISSIONS.ROLES_VIEW, PERMISSIONS.ROLES_MANAGE, PERMISSIONS.SETTINGS_MANAGE,
    // Granted to Super Admin only by default, which is exactly who can read
    // the trail today — so this changes nobody's access on deployment. What it
    // changes is that access is now GRANTABLE: an org that wants HR Admin or a
    // compliance officer to read the trail adds `audit.view` to that role in
    // the RBAC matrix instead of handing out `roles.manage`.
    PERMISSIONS.AUDIT_VIEW, PERMISSIONS.AUDIT_EXPORT,
    PERMISSIONS.CLIENTS_VIEW, PERMISSIONS.CLIENTS_MANAGE,
    PERMISSIONS.PROJECTS_VIEW, PERMISSIONS.PROJECTS_VIEW_OWN, PERMISSIONS.PROJECTS_MANAGE, PERMISSIONS.PROJECTS_MANAGE_ALL,
    PERMISSIONS.TIMESHEETS_SUBMIT, PERMISSIONS.TIMESHEETS_APPROVE,
    PERMISSIONS.INVOICES_VIEW, PERMISSIONS.INVOICES_VIEW_OWN, PERMISSIONS.INVOICES_DRAFT, PERMISSIONS.INVOICES_APPROVE,
    PERMISSIONS.INVOICES_RECORD_PAYMENT, PERMISSIONS.INVOICES_MANAGE_REMINDERS, PERMISSIONS.CREDIT_NOTES_ISSUE,
  ],
  [ROLES.HR_ADMIN]: [
    PERMISSIONS.EMPLOYEES_VIEW, PERMISSIONS.EMPLOYEES_CREATE, PERMISSIONS.EMPLOYEES_EDIT, PERMISSIONS.EMPLOYEES_VIEW_SALARY,
    PERMISSIONS.EMPLOYEES_VIEW_FULL,
    PERMISSIONS.DEPARTMENTS_VIEW, PERMISSIONS.DEPARTMENTS_MANAGE, PERMISSIONS.REPORTS_VIEW,
    PERMISSIONS.ATTENDANCE_VIEW, PERMISSIONS.ATTENDANCE_CLOCK, PERMISSIONS.ATTENDANCE_MANAGE,
    PERMISSIONS.LEAVE_VIEW, PERMISSIONS.LEAVE_APPLY, PERMISSIONS.LEAVE_APPROVE, PERMISSIONS.LEAVE_APPROVE_DEPT,
    PERMISSIONS.PAYROLL_VIEW,
    PERMISSIONS.FNF_VIEW, PERMISSIONS.FNF_PREPARE,
    PERMISSIONS.PERFORMANCE_VIEW, PERMISSIONS.PERFORMANCE_MANAGE, PERMISSIONS.PERFORMANCE_MANAGE_DEPT,
    PERMISSIONS.ROLES_VIEW,
    /*
     * HR Admin reads and exports the trail.
     *
     * It already holds the broadest employee-data access in the system —
     * create, edit, salary visibility, department management — and the trail is
     * how that access gets reviewed. Withholding it would mean the role with
     * the most to account for is the one that cannot see its own record.
     *
     * This is NOT the same as being able to change the trail: the AuditLog
     * model refuses every update and delete path (see models/auditImmutability.js),
     * so read access confers no ability to edit one's own history.
     */
    PERMISSIONS.AUDIT_VIEW, PERMISSIONS.AUDIT_EXPORT,
    PERMISSIONS.CLIENTS_VIEW, PERMISSIONS.CLIENTS_MANAGE,
    PERMISSIONS.PROJECTS_VIEW, PERMISSIONS.PROJECTS_VIEW_OWN, PERMISSIONS.PROJECTS_MANAGE_ALL,
    PERMISSIONS.TIMESHEETS_SUBMIT, PERMISSIONS.TIMESHEETS_APPROVE,
    // Reads invoices (it manages every project); drafting and approval are finance's and the PM's.
    PERMISSIONS.INVOICES_VIEW,
  ],
  [ROLES.HR_EXECUTIVE]: [
    PERMISSIONS.EMPLOYEES_VIEW, PERMISSIONS.EMPLOYEES_CREATE, PERMISSIONS.EMPLOYEES_EDIT, PERMISSIONS.EMPLOYEES_VIEW_FULL,
    PERMISSIONS.DEPARTMENTS_VIEW, PERMISSIONS.REPORTS_VIEW,
    PERMISSIONS.ATTENDANCE_VIEW, PERMISSIONS.ATTENDANCE_CLOCK, PERMISSIONS.ATTENDANCE_MANAGE,
    PERMISSIONS.LEAVE_VIEW, PERMISSIONS.LEAVE_APPLY, PERMISSIONS.LEAVE_APPROVE,
    // No Full & Final access: settlements are HR Admin's and finance's (product decision).
    PERMISSIONS.PERFORMANCE_VIEW,
    PERMISSIONS.PROJECTS_VIEW_OWN, PERMISSIONS.TIMESHEETS_SUBMIT,
  ],
  [ROLES.DEPARTMENT_MANAGER]: [
    PERMISSIONS.EMPLOYEES_VIEW, PERMISSIONS.EMPLOYEES_SCOPE_DEPT,
    PERMISSIONS.DEPARTMENTS_VIEW, PERMISSIONS.REPORTS_VIEW,
    PERMISSIONS.ATTENDANCE_VIEW_DEPT, PERMISSIONS.ATTENDANCE_CLOCK,
    PERMISSIONS.LEAVE_VIEW, PERMISSIONS.LEAVE_APPLY, PERMISSIONS.LEAVE_APPROVE_DEPT,
    // Appraisals for their own department only (product decision): no global performance.view.
    PERMISSIONS.PERFORMANCE_MANAGE_DEPT,
    PERMISSIONS.PROJECTS_VIEW_OWN, PERMISSIONS.PROJECTS_VIEW_DEPT, PERMISSIONS.TIMESHEETS_SUBMIT,
  ],
  [ROLES.PAYROLL_MANAGER]: [
    PERMISSIONS.EMPLOYEES_VIEW, PERMISSIONS.EMPLOYEES_VIEW_SALARY, PERMISSIONS.EMPLOYEES_VIEW_FULL,
    PERMISSIONS.DEPARTMENTS_VIEW, PERMISSIONS.REPORTS_VIEW,
    PERMISSIONS.ATTENDANCE_CLOCK,
    PERMISSIONS.LEAVE_APPLY,
    PERMISSIONS.PAYROLL_VIEW, PERMISSIONS.PAYROLL_VIEW_OWN, PERMISSIONS.PAYROLL_MANAGE,
    PERMISSIONS.FNF_VIEW, PERMISSIONS.FNF_APPROVE,
    // Finance reads every project and keeps the client master for invoicing.
    PERMISSIONS.CLIENTS_VIEW, PERMISSIONS.CLIENTS_MANAGE, PERMISSIONS.PROJECTS_VIEW,
    PERMISSIONS.TIMESHEETS_SUBMIT,
    // Finance drafts, approves and issues invoices, records payments and raises credit notes.
    PERMISSIONS.INVOICES_VIEW, PERMISSIONS.INVOICES_DRAFT, PERMISSIONS.INVOICES_APPROVE,
    PERMISSIONS.INVOICES_RECORD_PAYMENT, PERMISSIONS.INVOICES_MANAGE_REMINDERS, PERMISSIONS.CREDIT_NOTES_ISSUE,
  ],
  [ROLES.TEAM_LEAD]: [
    PERMISSIONS.EMPLOYEES_VIEW, PERMISSIONS.EMPLOYEES_SCOPE_DEPT,
    PERMISSIONS.DEPARTMENTS_VIEW, PERMISSIONS.REPORTS_VIEW,
    PERMISSIONS.ATTENDANCE_VIEW_DEPT, PERMISSIONS.ATTENDANCE_CLOCK,
    PERMISSIONS.LEAVE_VIEW, PERMISSIONS.LEAVE_APPLY, PERMISSIONS.LEAVE_APPROVE_DEPT,
    PERMISSIONS.PERFORMANCE_VIEW_OWN, PERMISSIONS.PERFORMANCE_MANAGE_DEPT,
    PERMISSIONS.PROJECTS_VIEW_OWN, PERMISSIONS.PROJECTS_VIEW_DEPT, PERMISSIONS.TIMESHEETS_SUBMIT,
  ],
  /*
   * Runs delivery: manages the projects they lead (team, milestones, status)
   * and approves the hours logged on them. Reads every project and the client
   * list, but cannot edit clients — that is finance's master data.
   */
  [ROLES.PROJECT_MANAGER]: [
    PERMISSIONS.EMPLOYEES_VIEW,
    PERMISSIONS.DEPARTMENTS_VIEW,
    PERMISSIONS.ATTENDANCE_CLOCK,
    PERMISSIONS.LEAVE_VIEW, PERMISSIONS.LEAVE_APPLY,
    PERMISSIONS.PAYROLL_VIEW_OWN,
    PERMISSIONS.PERFORMANCE_VIEW_OWN,
    PERMISSIONS.CLIENTS_VIEW,
    PERMISSIONS.PROJECTS_VIEW, PERMISSIONS.PROJECTS_VIEW_OWN, PERMISSIONS.PROJECTS_MANAGE,
    PERMISSIONS.TIMESHEETS_SUBMIT, PERMISSIONS.TIMESHEETS_APPROVE,
    // Drafts invoices for the projects they manage and reads those invoices.
    PERMISSIONS.INVOICES_VIEW_OWN, PERMISSIONS.INVOICES_DRAFT,
  ],
  [ROLES.EMPLOYEE]: [
    PERMISSIONS.EMPLOYEES_VIEW,
    PERMISSIONS.DEPARTMENTS_VIEW,
    PERMISSIONS.ATTENDANCE_CLOCK,
    PERMISSIONS.LEAVE_VIEW, PERMISSIONS.LEAVE_APPLY,
    PERMISSIONS.PAYROLL_VIEW_OWN,
    PERMISSIONS.PERFORMANCE_VIEW_OWN,
    PERMISSIONS.PROJECTS_VIEW_OWN, PERMISSIONS.TIMESHEETS_SUBMIT,
  ],
  /*
   * Guest is an EXTERNAL read-only role, so it does not hold EMPLOYEES_VIEW.
   *
   * The directory carries names, dates of birth and phone numbers for every
   * employee. Compensation was correctly scrubbed, but the personal details
   * were not, and an external auditor has no need for them. Department
   * structure — names, codes, headcount — carries no personal data and stays.
   */
  [ROLES.GUEST]: [
    PERMISSIONS.DEPARTMENTS_VIEW,
  ],
};

export const ROLE_METADATA = {
  [ROLES.SUPER_ADMIN]: { description: 'Unrestricted platform owner with full governance control.', isSystem: true },
  [ROLES.HR_ADMIN]: { description: 'Owns the employee lifecycle, org structure, and HR operations.', isSystem: true },
  [ROLES.HR_EXECUTIVE]: { description: 'Day-to-day HR operations: onboarding, attendance, and leave.', isSystem: true },
  [ROLES.DEPARTMENT_MANAGER]: { description: 'Leads a department; approves team leave and evaluates performance.', isSystem: true },
  [ROLES.PAYROLL_MANAGER]: { description: 'Owns compensation, payroll cycles, and statutory disbursement.', isSystem: true },
  [ROLES.TEAM_LEAD]: { description: 'Supervises a direct team with limited approval authority.', isSystem: true },
  [ROLES.PROJECT_MANAGER]: { description: 'Runs client projects: team, milestones and timesheet approval for the projects they manage.', isSystem: true },
  [ROLES.EMPLOYEE]: { description: 'Standard self-service access to personal records.', isSystem: true },
  [ROLES.GUEST]: { description: 'Restricted read-only preview access for external auditors.', isSystem: true },
};

export default { ROLES, ALL_ROLES, PERMISSIONS, PERMISSION_CATALOG, DEFAULT_ROLE_PERMISSIONS, ROLE_METADATA };
