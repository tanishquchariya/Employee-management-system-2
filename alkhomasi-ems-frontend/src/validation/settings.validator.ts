import { z } from 'zod';
import { todayKey } from '../config/locale';

export const companyProfileSchema = z.object({
  companyName: z.string().min(2, 'Company name is required'),
  legalName: z.string().min(2, 'Legal name is required'),
  taxId: z.string().optional(),
  primaryCurrency: z.string().min(1, 'Currency is required'),
  timeZone: z.string().min(1, 'TimeZone is required'),
  primaryEmail: z.string().email('Invalid email'),
  phone: z.string().optional(),
  website: z.string().optional(),
});

export type CompanyProfileInput = z.infer<typeof companyProfileSchema>;

export const organizationSettingsSchema = z.object({
  companyName: z.string().min(2, 'Company name is required'),
  legalName: z.string().min(2, 'Legal name is required'),
  taxId: z.string().min(1, 'Tax ID is required'),
  registrationNumber: z.string().optional(),
  website: z.string().url('Invalid website URL').or(z.literal('')),
  primaryEmail: z.string().email('Invalid primary email address'),
  primaryPhone: z.string().min(5, 'Primary phone is required'),
  address: z.string().min(3, 'Address is required'),
  city: z.string().min(2, 'City is required'),
  state: z.string().min(2, 'State is required'),
  pinCode: z.string().min(2, 'PIN code is required'),
  country: z.string().min(2, 'Country is required'),
  fiscalYearStartMonth: z.string().min(1, 'Fiscal year start month is required'),
  baseCurrency: z.string().min(1, 'Base currency is required'),
  logoUrl: z.string().optional(),
});

export const attendanceRulesSchema = z.object({
  standardWorkHoursPerDay: z.number().min(1, 'Work hours must be at least 1').max(24, 'Work hours cannot exceed 24'),
  shiftStartTime: z.string().min(1, 'Shift start time is required'),
  shiftEndTime: z.string().min(1, 'Shift end time is required'),
  gracePeriodMinutes: z.number().min(0, 'Grace period cannot be negative'),
  halfDayHoursThreshold: z.number().min(1, 'Half day threshold must be at least 1 hour'),
  overtimeThresholdHours: z.number().min(1, 'Overtime threshold must be at least 1 hour'),
  weekendDays: z.array(z.string()).min(1, 'At least one weekend day must be configured'),
  defaultBreakDurationMinutes: z.number().optional(),
});

export const leaveTypeRuleSchema = z.object({
  id: z.string(),
  name: z.string().min(2, 'Leave type name is required'),
  code: z.string().min(2, 'Leave code is required'),
  annualQuotaDays: z.number().min(0, 'Quota cannot be negative'),
  carryForwardLimitDays: z.number().min(0, 'Carry forward limit cannot be negative'),
  advanceNoticeDays: z.number().min(0, 'Advance notice days cannot be negative'),
  isPaid: z.boolean(),
  allowEncashment: z.boolean(),
  requireMedicalCertificate: z.boolean(),
  color: z.string(),
});

export const leaveRulesSchema = z.object({
  // Leave years are calendar years; the server refuses anything else.
  fiscalYearStart: z.literal('January', { message: 'Leave years run January–December (the calendar year).' }),
  carryForwardFromYear: z
    .number({ message: 'The carry-forward start year must be a year such as 2026.' })
    .int('The carry-forward start year must be a whole year, such as 2026.')
    .min(2000, 'The carry-forward start year must be 2000 or later.')
    .refine((y) => y <= Number(todayKey().slice(0, 4)) + 1, 'The carry-forward start year cannot be more than one year ahead.')
    .nullable(),
  minServiceDaysForEligibility: z.number().min(0, 'Min service days cannot be negative'),
  allowNegativeBalance: z.boolean(),
  // The API accepts 1 or 2; this allowed 3, which the server rejects.
  approvalLevelsRequired: z.number().min(1).max(2),
  leaveTypes: z.array(leaveTypeRuleSchema),
});

export const taxSlabRuleSchema = z.object({
  id: z.string(),
  tierName: z.string().min(1, 'Tier name is required'),
  minIncome: z.number().min(0),
  maxIncome: z.number().nullable(),
  taxRatePercent: z.number().min(0).max(100),
});

export const payrollRulesSchema = z.object({
  // Payroll runs monthly only; a stored legacy value must be changed to Monthly before saving.
  payFrequency: z.string().refine((v) => v === 'Monthly', 'Payroll runs monthly only. Choose Monthly as the payroll frequency.'),
  payDayOfMonth: z.number().min(1).max(31),
  currencySymbol: z.string().min(1, 'Currency symbol is required'),
  standardWorkDaysPerMonth: z.number().min(1).max(31),
  taxWithholdingPercentage: z.number().min(0).max(100),
  taxSlabs: z.array(taxSlabRuleSchema).optional(),
  pfContributionBasis: z.enum(['', 'CEILING', 'FULL_BASIC']),
  healthInsuranceDeduction: z.number().min(0),
  overtimeRateMultiplier: z.number().min(1.0),
  overtimeThresholdHoursPerDay: z.number().min(1).max(24),
  lopCalculationBasis: z.enum(['WorkingDays', 'CalendarDays', 'FixedBase']),
  allowLossOfPayDeductions: z.boolean(),
  bonusPayoutMonth: z.string(),
  directDepositCutoffDays: z.number().min(0),
  autoGeneratePayslipPdf: z.boolean(),
  requireMultiLevelPayrollApproval: z.boolean().optional(),
});

export const notificationSettingsSchema = z.object({
  emailEnabled: z.boolean(),
  smsEnabled: z.boolean(),
  pushEnabled: z.boolean(),
  slackWebhookEnabled: z.boolean(),
  slackWebhookUrl: z.string().optional(),
  digestFrequency: z.enum(['instant', 'daily', 'weekly']),
  alertCategories: z.object({
    onboarding: z.boolean(),
    leaveRequests: z.boolean(),
    payrollDisbursement: z.boolean(),
    attendanceExceptions: z.boolean(),
    performanceAppraisals: z.boolean(),
    systemSecurity: z.boolean(),
  }),
});

export const themeSettingsSchema = z.object({
  mode: z.enum(['light', 'dark', 'system']),
  accentColor: z.enum(['blue', 'emerald', 'indigo', 'rose', 'violet']),
  density: z.enum(['comfortable', 'compact', 'spacious']),
  showCompanyLogo: z.boolean(),
  enableAnimations: z.boolean(),
  sidebarCollapsedByDefault: z.boolean(),
});

export const generalConfigSchema = z.object({
  language: z.string().min(1),
  timezone: z.string().min(1),
  dateFormat: z.enum(['YYYY-MM-DD', 'MM/DD/YYYY', 'DD/MM/YYYY']),
  timeFormat: z.enum(['12h', '24h']),
  sessionTimeoutMinutes: z.number().min(1),
  maintenanceMode: z.boolean(),
  maintenanceMessage: z.string().min(1),
});

/**
 * Audit retention. MIRRORS the backend's `auditRetention` section schema.
 *
 * The rules that matter are the cross-field ones, and they are here for the
 * same reason they are on the server: a form that lets you save a period below
 * a recorded statutory minimum, then shows a 422, has told you the rule exists
 * only after you tried to break it.
 *
 * `verify-audit.mjs` asserts this mirror against the backend section so the two
 * cannot drift — the same arrangement as the audit display vocabulary.
 */
export const RETENTION_CATEGORY_KEYS = [
  'authentication', 'authorization', 'governance', 'payroll',
  'peopleData', 'workTime', 'configuration', 'trailAccess', 'notifications',
] as const;

export const retentionCategoryOverrideSchema = z.object({
  category: z.enum(RETENTION_CATEGORY_KEYS),
  retentionPeriodDays: z.number().int().min(0).max(36500),
  retainIndefinitely: z.boolean(),
  statutoryFloorDays: z.number().int().min(0).max(36500),
});

export const auditRetentionSchema = z.object({
  // 0 means UNSET. It is not a period of zero days and nothing treats it as one.
  retentionPeriodDays: z.number().int().min(0).max(36500),
  archivePolicy: z.enum(['', 'RETAIN_INDEFINITELY', 'ARCHIVE_THEN_DELETE', 'DELETE_AFTER_PERIOD']),
  archiveDestination: z.string().max(500),
  categoryOverrides: z.array(retentionCategoryOverrideSchema).max(40),
  legalHoldActive: z.boolean(),
  legalHoldReason: z.string().max(1000),
  exportRequiresReason: z.boolean(),
  exportMaxRows: z.number().int().min(0).max(50000),
  policyConfirmedBy: z.string().max(150),
  policyConfirmedAt: z.string().nullable(),
})
  .refine((d) => new Set(d.categoryOverrides.map((o) => o.category)).size === d.categoryOverrides.length, {
    message: 'A category may appear only once. Two overrides for one category have no defined precedence.',
    path: ['categoryOverrides'],
  })
  .refine((d) => d.categoryOverrides.every((o) => {
    const effective = o.retainIndefinitely ? Infinity : (o.retentionPeriodDays || d.retentionPeriodDays);
    return !o.statutoryFloorDays || !effective || effective >= o.statutoryFloorDays;
  }), {
    message: "A category's retention period cannot be shorter than the statutory minimum recorded for it.",
    path: ['categoryOverrides'],
  })
  .refine((d) => !d.legalHoldActive || d.legalHoldReason.trim().length > 0, {
    message: 'Record why a legal hold is in place. An unexplained hold cannot be lifted safely by anyone else.',
    path: ['legalHoldReason'],
  })
  .refine((d) => d.archivePolicy !== 'ARCHIVE_THEN_DELETE' || d.archiveDestination.trim().length > 0, {
    message: 'Name the archive destination, or choose a policy that does not archive.',
    path: ['archiveDestination'],
  });
