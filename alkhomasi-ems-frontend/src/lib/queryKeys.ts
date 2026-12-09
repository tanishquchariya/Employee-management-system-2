/**
 * Centralized Query Key Factory
 * Standardizes query key hierarchies across the application for reliable caching and invalidation.
 */

export const queryKeys = {
  // Employees
  employees: {
    all: ['employees'] as const,
    lists: () => [...queryKeys.employees.all, 'list'] as const,
    list: (filters?: object) => [...queryKeys.employees.lists(), filters || {}] as const,
    details: () => [...queryKeys.employees.all, 'detail'] as const,
    detail: (id: string) => [...queryKeys.employees.details(), id] as const,
    simple: () => [...queryKeys.employees.all, 'simple'] as const,
  },

  // Departments
  departments: {
    all: ['departments'] as const,
    lists: () => [...queryKeys.departments.all, 'list'] as const,
    list: (filters?: object) => [...queryKeys.departments.lists(), filters || {}] as const,
    details: () => [...queryKeys.departments.all, 'detail'] as const,
    detail: (id: string) => [...queryKeys.departments.details(), id] as const,
    analytics: (id?: string) => [...queryKeys.departments.all, 'analytics', id || 'all'] as const,
  },

  // Attendance
  attendance: {
    all: ['attendance'] as const,
    records: (filters?: object) => [...queryKeys.attendance.all, 'records', filters || {}] as const,
    calendar: (employeeId?: string, yearMonth?: string) => [...queryKeys.attendance.all, 'calendar', employeeId, yearMonth] as const,
    monthlyReport: (month?: string, deptId?: string) => [...queryKeys.attendance.all, 'monthly-report', month, deptId] as const,
    lateEntries: (deptId?: string) => [...queryKeys.attendance.all, 'late-entries', deptId] as const,
    otApprovals: () => [...queryKeys.attendance.all, 'ot-approvals'] as const,
    corrections: () => [...queryKeys.attendance.all, 'corrections'] as const,
    overtimeRequests: (status?: string) => [...queryKeys.attendance.all, 'overtime-requests', status] as const,
    shifts: () => [...queryKeys.attendance.all, 'shifts'] as const,
  },

  // Leave Management
  leave: {
    all: ['leave'] as const,
    requests: (filters?: object) => [...queryKeys.leave.all, 'requests', filters || {}] as const,
    balances: (employeeId?: string) => [...queryKeys.leave.all, 'balances', employeeId || 'me'] as const,
    calendar: (month?: string) => [...queryKeys.leave.all, 'calendar', month] as const,
    notifications: () => [...queryKeys.leave.all, 'notifications'] as const,
    openingBalances: (employeeId?: string) => [...queryKeys.leave.all, 'opening-balances', employeeId || 'me'] as const,
  },

  // Payroll
  payroll: {
    all: ['payroll'] as const,
    records: (filters?: object) => [...queryKeys.payroll.all, 'records', filters || {}] as const,
    structures: () => [...queryKeys.payroll.all, 'structures'] as const,
    history: () => [...queryKeys.payroll.all, 'history'] as const,
    bonusDeductions: (filters?: object) => [...queryKeys.payroll.all, 'bonus-deductions', filters || {}] as const,
    taxBrackets: () => [...queryKeys.payroll.all, 'tax-brackets'] as const,
    analytics: () => [...queryKeys.payroll.all, 'analytics'] as const,
    exclusions: (cycle: string) => [...queryKeys.payroll.all, 'exclusions', cycle] as const,
  },

  // Full & Final settlement
  fnf: {
    all: ['fnf'] as const,
    list: (filters?: object) => [...queryKeys.fnf.all, 'list', filters || {}] as const,
    detail: (id: string) => [...queryKeys.fnf.all, 'detail', id] as const,
    summary: () => [...queryKeys.fnf.all, 'summary'] as const,
    eligible: () => [...queryKeys.fnf.all, 'eligible'] as const,
    config: () => [...queryKeys.fnf.all, 'config'] as const,
  },

  // Clients, projects and timesheets
  clients: {
    all: ['clients'] as const,
    list: (filters?: object) => [...queryKeys.clients.all, 'list', filters || {}] as const,
    options: () => [...queryKeys.clients.all, 'options'] as const,
  },
  projects: {
    all: ['projects'] as const,
    list: (filters?: object) => [...queryKeys.projects.all, 'list', filters || {}] as const,
    detail: (id: string) => [...queryKeys.projects.all, 'detail', id] as const,
    assignments: (id: string) => [...queryKeys.projects.all, 'assignments', id] as const,
    hours: (id: string) => [...queryKeys.projects.all, 'hours', id] as const,
    activity: (id: string) => [...queryKeys.projects.all, 'activity', id] as const,
    summary: () => [...queryKeys.projects.all, 'summary'] as const,
    managers: () => [...queryKeys.projects.all, 'managers'] as const,
    forEmployee: (employeeId: string) => [...queryKeys.projects.all, 'employee', employeeId] as const,
  },
  timesheets: {
    all: ['timesheets'] as const,
    week: (weekStart: string) => [...queryKeys.timesheets.all, 'week', weekStart] as const,
    status: () => [...queryKeys.timesheets.all, 'status'] as const,
    approvals: (filters?: object) => [...queryKeys.timesheets.all, 'approvals', filters || {}] as const,
  },
  invoices: {
    all: ['invoices'] as const,
    list: (filters?: object) => [...queryKeys.invoices.all, 'list', filters || {}] as const,
    detail: (id: string) => [...queryKeys.invoices.all, 'detail', id] as const,
    summary: () => [...queryKeys.invoices.all, 'summary'] as const,
    receivables: () => [...queryKeys.invoices.all, 'receivables'] as const,
    config: () => [...queryKeys.invoices.all, 'config'] as const,
    unbilled: (projectId: string) => [...queryKeys.invoices.all, 'unbilled', projectId] as const,
    creditNotes: (filters?: object) => [...queryKeys.invoices.all, 'credit-notes', filters || {}] as const,
    reminders: (id: string) => [...queryKeys.invoices.all, 'reminders', id] as const,
  },

  // Performance
  performance: {
    all: ['performance'] as const,
    reviews: (filters?: object) => [...queryKeys.performance.all, 'reviews', filters || {}] as const,
    goals: (filters?: object) => [...queryKeys.performance.all, 'goals', filters || {}] as const,
    feedback: () => [...queryKeys.performance.all, 'feedback'] as const,
    promotions: () => [...queryKeys.performance.all, 'promotions'] as const,
    analytics: () => [...queryKeys.performance.all, 'analytics'] as const,
  },

  // Roles & Security
  roles: {
    all: ['roles'] as const,
    list: (filters?: object) => [...queryKeys.roles.all, 'list', filters || {}] as const,
    permissions: () => [...queryKeys.roles.all, 'permissions'] as const,
    /** The STORED role-permission matrix, from GET /roles/matrix. */
    matrix: () => [...queryKeys.roles.all, 'matrix'] as const,
  },

  // Reports
  reports: {
    all: ['reports'] as const,
    data: (type: string, filters?: object) => [...queryKeys.reports.all, 'data', type, filters || {}] as const,
    saved: () => [...queryKeys.reports.all, 'saved'] as const,
    scheduled: () => [...queryKeys.reports.all, 'scheduled'] as const,
    schedulerStatus: () => [...queryKeys.reports.all, 'scheduler-status'] as const,
    auditLogs: () => [...queryKeys.reports.all, 'audit-logs'] as const,
  },

  // Settings
  settings: {
    all: ['settings'] as const,
    system: () => [...queryKeys.settings.all, 'system'] as const,
  },

  // Dashboard
  dashboard: {
    all: ['dashboard'] as const,
    metrics: () => [...queryKeys.dashboard.all, 'metrics'] as const,
  },

  // Profile
  profile: {
    all: ['profile'] as const,
    me: () => [...queryKeys.profile.all, 'me'] as const,
  },

  // Notifications
  notifications: {
    all: ['notifications'] as const,
    list: (filters?: object) => [...queryKeys.notifications.all, 'list', filters || {}] as const,
    stats: () => [...queryKeys.notifications.all, 'stats'] as const,
  },

  // Team
  team: {
    all: ['team'] as const,
    list: (filters?: object) => [...queryKeys.team.all, 'list', filters || {}] as const,
  },

  // Users
  users: {
    all: ['users'] as const,
    list: (filters?: object) => [...queryKeys.users.all, 'list', filters || {}] as const,
  },

  // Designations
  designations: {
    all: ['designations'] as const,
    list: () => [...queryKeys.designations.all, 'list'] as const,
  },

  // Email Templates
  emailTemplates: {
    all: ['emailTemplates'] as const,
    list: () => [...queryKeys.emailTemplates.all, 'list'] as const,
  },

  // Certificates
  certificates: {
    all: ['certificates'] as const,
    templates: () => [...queryKeys.certificates.all, 'templates'] as const,
    history: () => [...queryKeys.certificates.all, 'history'] as const,
  },

  // Trainees
  trainees: {
    all: ['trainees'] as const,
    batches: () => [...queryKeys.trainees.all, 'batches'] as const,
    list: () => [...queryKeys.trainees.all, 'list'] as const,
  },

  // Appraisals
  appraisals: {
    all: ['appraisals'] as const,
    cycles: () => [...queryKeys.appraisals.all, 'cycles'] as const,
  },
};
