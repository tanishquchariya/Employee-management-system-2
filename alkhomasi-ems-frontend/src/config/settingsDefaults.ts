/**
 * Shape placeholder for first paint, and the frontend half of the settings
 * parity check (backend verify-settings-parity.mjs). Never a fallback for a
 * failed fetch.
 */
import {
  ALL_ROLES,
  getRolePermissionsMatrix,
  getRoleMetaData,
} from './permissions';
import {
  SystemSettingsData,
  RolePermissionConfig,
  FnfRules,
  InvoicingSettings,
} from '../types/settings';

const defaultRoleConfigs: RolePermissionConfig[] = ALL_ROLES.map((role) => ({
  role,
  description: getRoleMetaData(role).description,
  isSystemDefault: true,
  permissions: getRolePermissionsMatrix()[role] || [],
}));

/*
 * Full & Final policy. Mirrors the backend: unset values stay unset, and the
 * due-date rule and per-reason recovery flags are the product owner's stated
 * defaults.
 */
export const DEFAULT_FNF_RULES: FnfRules = {
  noticePeriodDefaultDays: null,
  noticeServedDayCount: '',
  noticeRecoveryBasis: '',
  noticeRecoveryDivisor: '',
  noticeRecoveryResigned: true,
  noticeRecoveryTerminated: false,
  noticeRecoveryAbsconded: true,
  leaveEncashmentBasis: '',
  leaveEncashmentDivisor: '',
  dueDateWorkingDays: 2,
};

/* Invoicing. Mirrors the backend: the prefixes are the organisation's series; LUT and bank stay blank until finance enters them. */
export const DEFAULT_INVOICING: InvoicingSettings = {
  invoicePrefix: 'AK',
  creditNotePrefix: 'AK/CN',
  lutArn: '',
  lutValidFrom: '',
  lutValidTo: '',
  bankAccountName: '',
  bankName: '',
  bankAccountNumber: '',
  bankIfsc: '',
  bankBranch: '',
  bankSwift: '',
  invoiceFooterNote: '',
  financeEmail: '',
  reminderBeforeDueDays: [3],
  reminderOverdueDays: [1, 7, 15, 30],
  reminderRepeatEveryDays: 15,
  reminderStopAfterDays: 90,
  reminderSendTimeIST: '09:00',
};

export const INITIAL_SETTINGS: SystemSettingsData = {
  organization: {
    // Organisation identity is authoritative in the database and arrives from
    // GET /settings (or GET /config before sign-in). These blanks exist only so
    // the shape is valid before the first response; shipping a real company's
    // name, tax ID and address in frontend source is what the audit flagged.
    companyName: '',
    legalName: '',
    taxId: '',
    registrationNumber: '',
    website: '',
    primaryEmail: '',
    primaryPhone: '',
    address: '',
    city: '',
    state: '',
    pinCode: '',
    country: '',
    fiscalYearStartMonth: 'April',
    // Mirrors the backend default. Was 'USD' against an India-only deployment
    // whose currency symbol is already ₹.
    baseCurrency: 'INR',
    logoUrl: '',
  },
  theme: {
    mode: 'system',
    accentColor: 'indigo',
    density: 'comfortable',
    showCompanyLogo: true,
    enableAnimations: true,
    sidebarCollapsedByDefault: false,
  },
  rolePermissions: defaultRoleConfigs,
  notifications: {
    emailEnabled: true,
    smsEnabled: false,
    pushEnabled: true,
    slackWebhookEnabled: true,
    slackWebhookUrl: 'https://hooks.slack.com/services/T00000000/B00000000/XXXXX',
    digestFrequency: 'daily',
    alertCategories: {
      onboarding: true,
      leaveRequests: true,
      payrollDisbursement: true,
      attendanceExceptions: true,
      performanceAppraisals: true,
      systemSecurity: true,
    },
  },
  emailTemplates: [
    {
      id: 'tpl-1',
      name: 'Employee Welcome & Portal Credentials',
      code: 'welcome_email',
      category: 'Onboarding',
      subject: 'Welcome to {{company_name}}! Account Setup Details',
      body: `Dear {{employee_name}},

Welcome to {{company_name}}! We are thrilled to have you join our team as {{job_title}} in the {{department}} department.

Your {{company_name}} portal credentials have been provisioned:
- Work Email: {{email}}
- Temporary Access Code: {{temp_password}}

Please log in to your portal at {{portal_url}} to complete your personal profile, review company handbooks, and update your bank account details.

Best regards,
The HR Team at {{company_name}}`,
      variables: ['employee_name', 'company_name', 'job_title', 'department', 'email', 'temp_password', 'portal_url'],
      lastModified: null, // never edited
    },
    {
      id: 'tpl-2',
      name: 'Monthly Pay Slip Availability Notice',
      code: 'payslip_notification',
      category: 'Payroll',
      subject: 'Your Monthly Pay Slip for {{pay_period}} is Available',
      body: `Hello {{employee_name}},

Your pay slip for {{pay_period}} has been generated and deposited to your bank account on file.

Summary of Disbursements:
- Net Payable Amount: {{net_pay}} {{currency}}
- Payment Method: Bank transfer (account ending {{account_last4}})

You can download your detailed PDF tax pay slip by visiting your {{company_name}} Profile > Documents tab.

Sincerely,
Finance & Payroll Dept.`,
      variables: ['employee_name', 'pay_period', 'net_pay', 'currency', 'account_last4'],
      lastModified: null, // never edited
    },
    {
      id: 'tpl-3',
      name: 'Leave Application Approved',
      code: 'leave_approved',
      category: 'Leave',
      subject: 'Leave Request Approved: {{leave_type}} ({{start_date}} to {{end_date}})',
      body: `Dear {{employee_name}},

Your request for {{leave_type}} from {{start_date}} through {{end_date}} (Total {{total_days}} days) has been APPROVED by {{approver_name}}.

Your updated leave balance:
- Remaining {{leave_type}} Balance: {{remaining_balance}} days.

Have a great time off!

Best,
{{company_name}} HR System`,
      variables: ['employee_name', 'leave_type', 'start_date', 'end_date', 'total_days', 'approver_name', 'remaining_balance'],
      lastModified: null, // never edited
    },
    {
      id: 'tpl-4',
      name: 'Leave Application Rejected',
      code: 'leave_rejected',
      category: 'Leave',
      subject: 'Update on Leave Request: {{leave_type}}',
      body: `Dear {{employee_name}},

Regrettably, your request for {{leave_type}} from {{start_date}} to {{end_date}} could not be approved at this time.

Reason provided by manager ({{approver_name}}):
"{{rejection_reason}}"

If you have questions, please reach out directly to your manager or HR business partner.

Regards,
{{company_name}} HR System`,
      variables: ['employee_name', 'leave_type', 'start_date', 'end_date', 'approver_name', 'rejection_reason'],
      lastModified: null, // never edited
    },
  ],
  attendanceRules: {
    standardWorkHoursPerDay: 8,
    shiftStartTime: '09:00',
    shiftEndTime: '17:00',
    gracePeriodMinutes: 15,
    halfDayHoursThreshold: 4,
    overtimeThresholdHours: 8,
    weekendDays: ['Saturday', 'Sunday'],
    defaultBreakDurationMinutes: 60,
    holidays: [
      { id: 'hol-1', name: "New Year's Day", date: '2026-01-01' },
      { id: 'hol-2', name: 'Memorial Day', date: '2026-05-25' },
      { id: 'hol-3', name: 'Independence Day', date: '2026-07-04' },
      { id: 'hol-4', name: 'Labor Day', date: '2026-09-07' },
      { id: 'hol-5', name: 'Thanksgiving Day', date: '2026-11-26' },
      { id: 'hol-6', name: 'Christmas Day', date: '2026-12-25' },
    ],
  },
  payrollRules: {
    payFrequency: 'Monthly',
    payDayOfMonth: 28,
    // Mirrors the backend default. Drift here shows as one currency symbol
    // before settings load and another after.
    currencySymbol: '₹',
    standardWorkDaysPerMonth: 22,
    taxWithholdingPercentage: 15,
    /*
     * NOT UPDATED FOR INDIAN PAYROLL — these are placeholders, and they mirror
     * the backend's own stance (see settings.defaults.js). The tiers below are
     * company-configured withholding bands, not the statutory slabs. The Indian
     * statutory model lives in the backend's
     * config/statutory.india.fy2026-27.js and is gated on the MONEY-1 and
     * MONEY-2 decisions.
     */
    taxSlabs: [
      { id: 'ts-1', tierName: 'Tier 1 (Tax-Free Baseline)', minIncome: 0, maxIncome: 1500, taxRatePercent: 0 },
      { id: 'ts-2', tierName: 'Tier 2 (Basic Bracket)', minIncome: 1500, maxIncome: 4500, taxRatePercent: 10 },
      { id: 'ts-3', tierName: 'Tier 3 (Standard Bracket)', minIncome: 4500, maxIncome: 8500, taxRatePercent: 18 },
      { id: 'ts-4', tierName: 'Tier 4 (High Income Bracket)', minIncome: 8500, maxIncome: 15000, taxRatePercent: 24 },
      { id: 'ts-5', tierName: 'Tier 5 (Executive Top Bracket)', minIncome: 15000, maxIncome: null, taxRatePercent: 30 },
    ],
    /*
     * `providentFundEmployeeRate: 6.2` and `esiEmployeeRate: 1.45` have been
     * REMOVED. Those are the US Social Security and Medicare rates wearing
     * Indian field names: payrollEngine read them, computed `socialSecurity`
     * and `medicare`, and then folded both into the displayed provident-fund
     * figure. Nothing reads them now.
     *
     * `providentFundRate` has also been REMOVED. It was a statutory rate in an
     * editable settings form, never ratified, and already dead code: every
     * salary structure carried a schema default of 12 which the engine
     * preferred, so no payslip ever used it.
     *
     * What remains is the policy — whether to contribute above the ₹15,000
     * ceiling — and it is unset on purpose. Mirrors the backend default.
     */
    pfContributionBasis: '' as const,
    /*
     * The statutory floor — basic + DA at no less than half of total
     * remuneration. Mirrors the backend default; `verify-settings-parity.mjs`
     * compares the two and the whole reason that check exists is that a
     * divergence here would show an administrator a split the server does not
     * hold.
     */
    basicPercentOfCTC: 50,
    healthInsuranceDeduction: 120.0,
    overtimeRateMultiplier: 1.5,
    overtimeThresholdHoursPerDay: 8,
    lopCalculationBasis: 'WorkingDays',
    allowLossOfPayDeductions: true,
    bonusPayoutMonth: 'December',
    directDepositCutoffDays: 3,
    autoGeneratePayslipPdf: true,
    requireMultiLevelPayrollApproval: false,
  },
  leaveRules: {
    /*
     * Fallback mirror of the backend's confirmed Indian leave structure
     * (settings.defaults.js).
     *
     * This block is what the leave form falls back to before settings load. It
     * still held the pre-India set (ANNUAL / SICK / PARENTAL / UNPAID on a
     * older calendar), so a request filed before settings arrived was
     * filed against a leave type the backend no longer accepts. Kept
     * byte-comparable with the server defaults — verify-settings-parity.mjs
     * asserts they do not drift.
     */
    // Leave years are calendar years (January–December); payroll keeps April–March.
    fiscalYearStart: 'January',
    // Not set up until HR chooses the year whose opening balances it records.
    carryForwardFromYear: null,
    minServiceDaysForEligibility: 30,
    allowNegativeBalance: false,
    approvalLevelsRequired: 1,
    leaveTypes: [
      {
        id: 'lt-el',
        name: 'Earned / Privilege Leave',
        code: 'EL',
        annualQuotaDays: 18,
        carryForwardLimitDays: 30,
        advanceNoticeDays: 7,
        isPaid: true,
        allowEncashment: false,
        requireMedicalCertificate: false,
        color: 'bg-emerald-500',
      },
      {
        id: 'lt-cl',
        name: 'Casual Leave',
        code: 'CL',
        annualQuotaDays: 12,
        carryForwardLimitDays: 0,
        advanceNoticeDays: 1,
        isPaid: true,
        allowEncashment: false,
        requireMedicalCertificate: false,
        color: 'bg-sky-500',
      },
      {
        id: 'lt-sl',
        name: 'Sick Leave',
        code: 'SL',
        annualQuotaDays: 12,
        carryForwardLimitDays: 0,
        advanceNoticeDays: 0,
        isPaid: true,
        allowEncashment: false,
        requireMedicalCertificate: false,
        color: 'bg-amber-500',
      },
      {
        // Statutory: Maternity Benefit Act 1961 — 26 weeks (182 days).
        id: 'lt-ml',
        name: 'Maternity Leave',
        code: 'MATERNITY',
        annualQuotaDays: 182,
        carryForwardLimitDays: 0,
        advanceNoticeDays: 0,
        isPaid: true,
        allowEncashment: false,
        requireMedicalCertificate: false,
        color: 'bg-pink-500',
      },
      {
        // Not statutory in India — company allowance.
        id: 'lt-pl',
        name: 'Paternity Leave',
        code: 'PATERNITY',
        annualQuotaDays: 5,
        carryForwardLimitDays: 0,
        advanceNoticeDays: 7,
        isPaid: true,
        allowEncashment: false,
        requireMedicalCertificate: false,
        color: 'bg-violet-500',
      },
      {
        id: 'lt-lop',
        name: 'Loss of Pay',
        code: 'LOP',
        annualQuotaDays: 0,
        carryForwardLimitDays: 0,
        advanceNoticeDays: 3,
        isPaid: false,
        allowEncashment: false,
        requireMedicalCertificate: false,
        color: 'bg-slate-500',
      },
      {
        id: 'lt-comp',
        name: 'Compensatory Off',
        code: 'COMP',
        annualQuotaDays: 12,
        carryForwardLimitDays: 0,
        advanceNoticeDays: 1,
        isPaid: true,
        allowEncashment: false,
        requireMedicalCertificate: false,
        color: 'bg-teal-500',
      },
    ],
  },
  /*
   * Audit retention — mirroring the backend defaults exactly, which is the
   * whole point of this object: it is the fallback the settings screen shows
   * before the server answers, and a value here the server does not hold is a
   * policy an administrator would believe is in force.
   *
   * These were every-field-unset until 2026-09-25, when the operator recorded a
   * period and per-category floors. The floors themselves live in the backend
   * defaults and arrive with the settings document; they are not duplicated
   * here, because `categoryOverrides` carries `floorSource` — the attribution
   * that keeps "recorded by a person, pending their accountant" distinct from
   * "the statute says so" — and a copy of a number without its attribution is
   * exactly the thing that attribution exists to prevent.
   *
   * `RETAIN_INDEFINITELY` is the non-destructive policy. Nothing is removed
   * under it, and nothing can be removed at all while the immutability hooks
   * refuse every delete path unconditionally.
   */
  auditRetention: {
    retentionPeriodDays: 2920,
    archivePolicy: 'RETAIN_INDEFINITELY',
    archiveDestination: '',
    categoryOverrides: [],
    legalHoldActive: false,
    legalHoldReason: '',
    exportRequiresReason: false,
    exportMaxRows: 0,
    policyConfirmedBy: 'Amit (al-khomasi)',
    policyConfirmedAt: null,
  },
  fnfRules: DEFAULT_FNF_RULES,
  invoicing: DEFAULT_INVOICING,
  general: {
    // Mirror the backend defaults exactly; these were 'English (US)' and
    // 'America/Los_Angeles (PST)'.
    language: 'en-IN',
    timezone: 'Asia/Kolkata',
    // DD/MM/YYYY is the convention in India; mirrors the backend default.
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
    sessionTimeoutMinutes: 30,
    maintenanceMode: false,
    maintenanceMessage: 'The platform is currently undergoing scheduled maintenance. Services will resume shortly.',
  },
};
