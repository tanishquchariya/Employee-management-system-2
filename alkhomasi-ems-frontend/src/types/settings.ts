import { UserRole } from '../config/permissions';

export interface OrganizationSettings {
  companyName: string;
  legalName: string;
  taxId: string;
  registrationNumber: string;
  website: string;
  primaryEmail: string;
  primaryPhone: string;
  address: string;
  city: string;
  state: string;
  pinCode: string;
  country: string;
  fiscalYearStartMonth: string; // "January", "April", etc.
  baseCurrency: string; // ISO 4217 code; always "INR" in this deployment
  logoUrl?: string;
}

export interface ThemeSettings {
  mode: 'light' | 'dark' | 'system';
  accentColor: 'blue' | 'emerald' | 'indigo' | 'rose' | 'violet';
  density: 'comfortable' | 'compact' | 'spacious';
  showCompanyLogo: boolean;
  enableAnimations: boolean;
  sidebarCollapsedByDefault: boolean;
}

export type PermissionAction = 'view' | 'create' | 'edit' | 'delete' | 'approve';

export interface ModulePermission {
  module: string;
  actions: {
    view: boolean;
    create: boolean;
    edit: boolean;
    delete: boolean;
    approve: boolean;
  };
}

export interface RolePermissionConfig {
  role: UserRole;
  description: string;
  isSystemDefault: boolean;
  permissions: string[];
}

export interface NotificationSettings {
  emailEnabled: boolean;
  smsEnabled: boolean;
  pushEnabled: boolean;
  slackWebhookEnabled: boolean;
  slackWebhookUrl: string;
  digestFrequency: 'instant' | 'daily' | 'weekly';
  alertCategories: {
    onboarding: boolean;
    leaveRequests: boolean;
    payrollDisbursement: boolean;
    attendanceExceptions: boolean;
    performanceAppraisals: boolean;
    systemSecurity: boolean;
  };
}

export interface EmailTemplate {
  id: string;
  name: string;
  code: string;
  category: 'Onboarding' | 'Payroll' | 'Leave' | 'Performance' | 'Security';
  subject: string;
  body: string;
  variables: string[];
  lastModified: string | null;
}

export interface CompanyHoliday {
  id: string;
  name: string;
  date: string; // YYYY-MM-DD
}

export interface AttendanceRules {
  standardWorkHoursPerDay: number;
  shiftStartTime: string; // e.g. "09:00"
  shiftEndTime: string; // e.g. "17:00"
  gracePeriodMinutes: number;
  halfDayHoursThreshold: number;
  overtimeThresholdHours: number;
  // The overtime multiplier is PayrollRules.overtimeRateMultiplier only.
  weekendDays: string[]; // ["Saturday", "Sunday"]
  defaultBreakDurationMinutes?: number;
  holidays?: CompanyHoliday[];
}

export interface TaxSlabRule {
  id: string;
  tierName: string;
  minIncome: number;
  maxIncome: number | null;
  taxRatePercent: number;
}

export interface PayrollRules {
  payFrequency: 'Monthly' | 'Semi-Monthly' | 'Bi-Weekly' | 'Weekly';
  payDayOfMonth: number; // e.g. 28
  currencySymbol: string;
  standardWorkDaysPerMonth: number;
  taxWithholdingPercentage: number;
  taxSlabs?: TaxSlabRule[];
  /**
   * Whether to contribute provident fund above the ₹15,000 statutory ceiling.
   *
   * Replaces `providentFundRate`, which was a statutory rate in an editable
   * form. Rates and the ceiling are law and live in the backend's dated
   * statutory config. Empty means unset — the engine refuses rather than
   * defaulting, because the two choices change real money.
   */
  pfContributionBasis: '' | 'CEILING' | 'FULL_BASIC';

  /**
   * Basic salary as a percentage of CTC — the wage base provident fund, ESI
   * and gratuity are all calculated on.
   *
   * `null` means unset, and the salary-structure endpoint refuses while it is:
   * a wrong split produces a wrong statutory liability, and an inconsistent
   * one produces different liabilities for two people on the same package.
   * A value below 50 is rejected on write — basic + DA + retaining allowance
   * must be at least half of total remuneration.
   *
   * It replaced a literal in `SalaryStructureModal` that computed basic as
   * 50% of CTC and submitted it.
   */
  basicPercentOfCTC: number | null;
  healthInsuranceDeduction: number;
  overtimeRateMultiplier: number;
  overtimeThresholdHoursPerDay: number;
  lopCalculationBasis: 'WorkingDays' | 'CalendarDays' | 'FixedBase';
  allowLossOfPayDeductions: boolean;
  bonusPayoutMonth: string;
  directDepositCutoffDays: number;
  autoGeneratePayslipPdf: boolean;
  requireMultiLevelPayrollApproval?: boolean;
}

export interface LeaveTypeRule {
  id: string;
  name: string;
  code: string;
  annualQuotaDays: number;
  carryForwardLimitDays: number;
  advanceNoticeDays: number;
  isPaid: boolean;
  allowEncashment: boolean;
  requireMedicalCertificate: boolean;
  color: string;
}

export interface LeaveRules {
  /** Leave years are calendar years: always 'January' (payroll's financial year is separate). */
  fiscalYearStart: string;
  /** First leave year with recorded opening carry-forward balances; null = carry-forward not set up. */
  carryForwardFromYear: number | null;
  minServiceDaysForEligibility: number;
  allowNegativeBalance: boolean;
  approvalLevelsRequired: number; // 1 or 2
  leaveTypes: LeaveTypeRule[];
}

export interface GeneralConfig {
  language: string;
  timezone: string;
  dateFormat: 'YYYY-MM-DD' | 'MM/DD/YYYY' | 'DD/MM/YYYY';
  timeFormat: '12h' | '24h';
  sessionTimeoutMinutes: number;
  /* `auditLogLevel` removed: it had no consumer on either side. */
  maintenanceMode: boolean;
  maintenanceMessage: string;
}

/**
 * Audit retention. Mirrors the backend's `auditRetention` settings section.
 *
 * `retentionPeriodDays: 0` and `archivePolicy: ''` mean UNSET — not "zero days"
 * and not "no archiving". Nothing in this application treats them as values;
 * the backend refuses every retention action until they are set deliberately.
 */
export type ArchivePolicy = '' | 'RETAIN_INDEFINITELY' | 'ARCHIVE_THEN_DELETE' | 'DELETE_AFTER_PERIOD';

export interface RetentionCategoryOverride {
  category: string;
  retentionPeriodDays: number;
  retainIndefinitely: boolean;
  /** The statutory minimum. Unset by default — it is a legal determination. */
  statutoryFloorDays: number;
}

export interface AuditRetentionSettings {
  retentionPeriodDays: number;
  archivePolicy: ArchivePolicy;
  archiveDestination: string;
  categoryOverrides: RetentionCategoryOverride[];
  legalHoldActive: boolean;
  legalHoldReason: string;
  exportRequiresReason: boolean;
  exportMaxRows: number;
  policyConfirmedBy: string;
  policyConfirmedAt: string | null;
}

/** Full & Final policy. '' / null means not set; submit and approve refuse on it. */
export type FnfDivisorRule = '' | '26' | '30' | 'CALENDAR_DAYS' | 'WORKING_DAYS';
export type FnfPayBasis = '' | 'BASIC' | 'BASIC_DA' | 'GROSS';
export interface FnfRules {
  noticePeriodDefaultDays: number | null;
  noticeServedDayCount: '' | 'CALENDAR_INCLUSIVE' | 'CALENDAR_EXCLUSIVE';
  noticeRecoveryBasis: FnfPayBasis;
  noticeRecoveryDivisor: FnfDivisorRule;
  noticeRecoveryResigned: boolean;
  noticeRecoveryTerminated: boolean;
  noticeRecoveryAbsconded: boolean;
  leaveEncashmentBasis: FnfPayBasis;
  leaveEncashmentDivisor: FnfDivisorRule;
  dueDateWorkingDays: number | null;
}

/** Invoicing: number prefixes, the LUT and the remittance account. '' means not set; issuing refuses on it. */
export interface InvoicingSettings {
  invoicePrefix: string;
  creditNotePrefix: string;
  lutArn: string;
  lutValidFrom: string;
  lutValidTo: string;
  bankAccountName: string;
  bankName: string;
  bankAccountNumber: string;
  bankIfsc: string;
  bankBranch: string;
  bankSwift: string;
  invoiceFooterNote: string;
  /* Payment reminders: '' = finance mailbox not set. Days are IST calendar days. */
  financeEmail: string;
  reminderBeforeDueDays: number[];
  reminderOverdueDays: number[];
  reminderRepeatEveryDays: number;
  reminderStopAfterDays: number;
  reminderSendTimeIST: string;
}

export interface SystemSettingsData {
  organization: OrganizationSettings;
  theme: ThemeSettings;
  rolePermissions: RolePermissionConfig[];
  notifications: NotificationSettings;
  emailTemplates: EmailTemplate[];
  attendanceRules: AttendanceRules;
  payrollRules: PayrollRules;
  leaveRules: LeaveRules;
  auditRetention: AuditRetentionSettings;
  /* Absent on a settings document written before the section existed. */
  fnfRules?: FnfRules;
  /* Absent on a settings document written before the section existed. */
  invoicing?: InvoicingSettings;
  general: GeneralConfig;
}
