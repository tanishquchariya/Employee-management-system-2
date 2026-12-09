import { z } from 'zod';
import {
  TAN_PATTERN, GSTIN_PATTERN, PF_ESTABLISHMENT_PATTERN, ESIC_ESTABLISHMENT_PATTERN,
} from '../../utils/indianIdentifiers.js';
import { Router } from 'express';
import * as service from './settings.service.js';
import { DEFAULT_SETTINGS } from './settings.defaults.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/ApiResponse.js';
import { validate, issueMessage } from '../../middleware/validate.middleware.js';
import { requirePermissions } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS } from '../../config/permissions.js';
import { RETENTION_CATEGORY_KEYS } from '../../config/auditRetention.js';
import { ApiError } from '../../utils/ApiError.js';
import * as audit from '../audit/audit.service.js';
import { prefixProblem } from '../../engines/invoice.engine.js';
import { isValidDateKey, currentYear } from '../../utils/dates.js';
import { isValidEmail } from '../../services/mail.service.js';

/* A list of whole days: bounded, at most `max` entries, no duplicates. */
const dayList = (label, min, maxDay, maxItems) => z.array(
  z.number({ error: `${label}: each entry must be a whole number of days.` })
    .int(`${label}: each entry must be a whole number of days.`)
    .min(min, `${label}: each entry must be at least ${min}.`).max(maxDay, `${label}: each entry must be at most ${maxDay}.`),
).max(maxItems, `${label}: at most ${maxItems} entries.`)
  .refine((list) => new Set(list).size === list.length, `${label}: the same day is listed twice.`);

const time24 = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time must be in 24-hour HH:MM format.');
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format.');

/**
 * Each settings section has its own schema. Business invariants that the plain
 * type system cannot express (a shift that ends before it starts, tax slabs
 * that leave gaps) are enforced with refinements here, so an administrator
 * cannot save a configuration the engines would then mis-handle.
 */
const sectionSchemas = {
  organization: z.object({
    companyName: z.string().trim().min(2, 'Company name is required.').max(150),
    legalName: z.string().max(200).optional().default(''),
    taxId: z.string().max(60).optional().default(''),
    registrationNumber: z.string().max(60).optional().default(''),
    /*
     * Employer statutory registrations. Optional so the fields can sit empty
     * until HR has them, but format-checked once entered — a typo here is
     * copied onto a TDS or ECR filing, where it is somebody's job to unpick.
     */
    tan: z.string().trim().toUpperCase().regex(TAN_PATTERN,
      'TAN must be 4 letters, 5 digits, then a letter (e.g. ABCD12345E).').optional().or(z.literal('')),
    gstin: z.string().trim().toUpperCase().regex(GSTIN_PATTERN,
      'GSTIN must be 15 characters (e.g. 23ABCDE1234F1Z5).').optional().or(z.literal('')),
    pfEstablishmentCode: z.string().trim().toUpperCase().regex(PF_ESTABLISHMENT_PATTERN,
      'Enter the EPFO establishment code as issued (letters, digits, / or -).').optional().or(z.literal('')),
    esicEstablishmentCode: z.string().trim().regex(ESIC_ESTABLISHMENT_PATTERN,
      'ESIC employer code must be exactly 17 digits.').optional().or(z.literal('')),
    website: z.string().max(300).optional().default(''),
    primaryEmail: z.string().email('Please supply a valid contact email.').or(z.literal('')),
    primaryPhone: z.string().max(40).optional().default(''),
    address: z.string().max(300).optional().default(''),
    city: z.string().max(100).optional().default(''),
    state: z.string().max(100).optional().default(''),
    zipCode: z.string().max(20).optional().default(''),
    country: z.string().max(100).optional().default(''),
    fiscalYearStartMonth: z.string().max(20).optional().default('April'),
    baseCurrency: z.string().min(3).max(5).optional().default('INR'),
    logoUrl: z.string().max(1000).optional().default(''),
  }),

  theme: z.object({
    mode: z.enum(['light', 'dark', 'system']),
    accentColor: z.enum(['blue', 'emerald', 'indigo', 'rose', 'violet']),
    density: z.enum(['comfortable', 'compact', 'spacious']),
    showCompanyLogo: z.boolean(),
    enableAnimations: z.boolean(),
    sidebarCollapsedByDefault: z.boolean(),
  }),

  notifications: z.object({
    emailEnabled: z.boolean(),
    smsEnabled: z.boolean(),
    pushEnabled: z.boolean(),
    slackWebhookEnabled: z.boolean(),
    slackWebhookUrl: z.string().max(500).optional().default(''),
    digestFrequency: z.enum(['instant', 'daily', 'weekly']),
    alertCategories: z.object({
      onboarding: z.boolean(),
      leaveRequests: z.boolean(),
      payrollDisbursement: z.boolean(),
      attendanceExceptions: z.boolean(),
      performanceAppraisals: z.boolean(),
      systemSecurity: z.boolean(),
    }),
  }).refine((data) => !data.slackWebhookEnabled || data.slackWebhookUrl.startsWith('https://'), {
    message: 'A valid HTTPS webhook URL is required when Slack delivery is enabled.',
    path: ['slackWebhookUrl'],
  }),

  emailTemplates: z.array(z.object({
    id: z.string().max(60),
    name: z.string().min(1).max(150),
    code: z.string().min(1).max(60),
    category: z.enum(['Onboarding', 'Payroll', 'Leave', 'Performance', 'Security']),
    subject: z.string().min(1).max(300),
    body: z.string().min(1).max(20000),
    variables: z.array(z.string().max(60)).max(40).optional().default([]),
    lastModified: z.string().nullable().optional(),
  })).max(50),

  attendanceRules: z.object({
    standardWorkHoursPerDay: z.coerce.number().min(1).max(24),
    shiftStartTime: time24,
    shiftEndTime: time24,
    gracePeriodMinutes: z.coerce.number().int().min(0).max(180),
    halfDayHoursThreshold: z.coerce.number().min(0).max(24),
    overtimeThresholdHours: z.coerce.number().min(0).max(24),
    // The overtime multiplier is payrollRules.overtimeRateMultiplier only; one sent here is dropped.
    // Real day names, and at least one working day left: a seven-day weekend
    // makes every leave request "no working days" and nobody can be absent.
    weekendDays: z.array(z.enum(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']))
      .max(6, 'At least one day of the week must be a working day.')
      .refine((days) => new Set(days).size === days.length, 'A weekend day is listed twice.'),
    defaultBreakDurationMinutes: z.coerce.number().int().min(0).max(300).optional(),
    /*
     * Stored in date order.
     *
     * The list was kept in insertion order, so the holiday calendar showed
     * Ram Navami (27 March) above Id-ul-Fitr (21 March) and any holiday added
     * later appeared at the bottom whatever its date. Sorting on write means
     * every reader — the settings page, the leave calendar, the dashboard — is
     * chronological without each having to remember to sort.
     */
    holidays: z.array(z.object({
      id: z.string().max(60),
      name: z.string().trim().min(1).max(150),
      date: dateKey.refine(isValidDateKey, 'That date does not exist on the calendar.'),
    })).max(60).optional()
      .refine((list) => !list || new Set(list.map((h) => h.date)).size === list.length, {
        message: 'Two holidays fall on the same date.',
      })
      .transform((list) => (list ? [...list].sort((a, b) => a.date.localeCompare(b.date)) : list)),
  }).refine((data) => data.halfDayHoursThreshold < data.standardWorkHoursPerDay, {
    message: 'The half-day threshold must be shorter than a standard working day.',
    path: ['halfDayHoursThreshold'],
  }),

  payrollRules: z.object({
    // Payroll runs monthly only. Older documents may still hold another value (readable); a save must choose Monthly.
    payFrequency: z.string().refine((v) => v === 'Monthly', {
      message: 'Payroll runs monthly only. Choose Monthly as the payroll frequency.',
    }),
    payDayOfMonth: z.coerce.number().int().min(1).max(31),
    currencySymbol: z.string().min(1).max(5),
    standardWorkDaysPerMonth: z.coerce.number().int().min(1).max(31),
    taxWithholdingPercentage: z.coerce.number().min(0).max(100),
    taxSlabs: z.array(z.object({
      id: z.string().max(60),
      tierName: z.string().min(1).max(100),
      minIncome: z.coerce.number().min(0),
      maxIncome: z.coerce.number().min(0).nullable(),
      taxRatePercent: z.coerce.number().min(0).max(100),
    })).max(20).optional(),
    pfContributionBasis: z.enum(['', 'CEILING', 'FULL_BASIC']),
    /*
     * Null means "not set", which the salary-structure endpoint refuses on.
     * A number must clear the statutory floor: basic + DA + retaining
     * allowance at no less than 50% of total remuneration. Rejected on write
     * rather than clamped, because clamping would store a percentage nobody
     * chose and report it back as configured.
     */
    basicPercentOfCTC: z.coerce
      .number()
      .min(50, 'Basic salary must be at least 50% of CTC — the statutory floor for basic + DA.')
      .max(100)
      .nullable()
      .optional(),
    healthInsuranceDeduction: z.coerce.number().min(0),
    overtimeRateMultiplier: z.coerce.number().min(1).max(5),
    overtimeThresholdHoursPerDay: z.coerce.number().min(0).max(24),
    lopCalculationBasis: z.enum(['WorkingDays', 'CalendarDays', 'FixedBase']),
    allowLossOfPayDeductions: z.boolean(),
    bonusPayoutMonth: z.string().max(20),
    directDepositCutoffDays: z.coerce.number().int().min(0).max(31),
    autoGeneratePayslipPdf: z.boolean(),
    requireMultiLevelPayrollApproval: z.boolean().optional(),
  }).refine(
    (data) => {
      // Slabs must be contiguous and ascending, otherwise income can fall
      // through a gap and escape taxation entirely.
      const slabs = [...(data.taxSlabs || [])].sort((a, b) => a.minIncome - b.minIncome);
      for (let i = 0; i < slabs.length; i += 1) {
        const current = slabs[i];
        if (current.maxIncome !== null && current.maxIncome <= current.minIncome) return false;
        const next = slabs[i + 1];
        if (next && current.maxIncome !== null && next.minIncome !== current.maxIncome) return false;
        if (next && current.maxIncome === null) return false;
      }
      return true;
    },
    { message: 'Tax slabs must form a continuous ascending range with no gaps or overlaps.', path: ['taxSlabs'] }
  ),

  leaveRules: z.object({
    // Leave years are calendar years (January–December); payroll's financial year is separate.
    fiscalYearStart: z.literal('January', { error: 'Leave years run January–December (the calendar year).' }),
    /*
     * First leave year whose carry-in is known: its opening balances are
     * recorded by HR, later years are derived. Null = carry-forward not set up,
     * so none is applied.
     */
    carryForwardFromYear: z.union([
      z.null(),
      z.coerce.number({ error: 'The carry-forward start year must be a year such as 2026.' })
        .int('The carry-forward start year must be a whole year, such as 2026.')
        .min(2000, 'The carry-forward start year must be 2000 or later.')
        .refine((y) => y <= currentYear() + 1, 'The carry-forward start year cannot be more than one year ahead.'),
    ]).optional().default(null),
    minServiceDaysForEligibility: z.coerce.number().int().min(0).max(3650),
    allowNegativeBalance: z.boolean(),
    approvalLevelsRequired: z.coerce.number().int().min(1).max(2),
    leaveTypes: z.array(z.object({
      id: z.string().max(60),
      name: z.string().min(1).max(100),
      code: z.string().min(1).max(40),
      annualQuotaDays: z.coerce.number().min(0).max(365),
      carryForwardLimitDays: z.coerce.number().min(0).max(365),
      advanceNoticeDays: z.coerce.number().int().min(0).max(365),
      isPaid: z.boolean(),
      allowEncashment: z.boolean(),
      requireMedicalCertificate: z.boolean(),
      color: z.string().max(20),
    })).min(1, 'At least one leave type must be configured.').max(30),
  }).refine(
    (data) => new Set(data.leaveTypes.map((t) => t.code)).size === data.leaveTypes.length,
    { message: 'Leave type codes must be unique.', path: ['leaveTypes'] }
  ),
  /*
   * A carry-forward ceiling is deliberately NOT bounded by the annual quota.
   *
   * It caps an ACCUMULATED balance, which builds up across leave (calendar) years, so
   * it legitimately exceeds one year's entitlement — al-khomasi's confirmed
   * policy is 18 days of EL a year accumulating to a ceiling of 30. The former
   * `cap <= quota` rule encoded a single-year reading and would have rejected
   * that. The 0-365 bound on the field itself still catches a fat-fingered
   * value.
   */

  /* Full & Final policy. Unset ('' / null) saves; submit and approve refuse on it. */
  fnfRules: z.object({
    noticePeriodDefaultDays: z.coerce.number().int().min(0).max(365).nullable(),
    noticeServedDayCount: z.enum(['', 'CALENDAR_INCLUSIVE', 'CALENDAR_EXCLUSIVE']),
    noticeRecoveryBasis: z.enum(['', 'BASIC', 'BASIC_DA', 'GROSS']),
    noticeRecoveryDivisor: z.enum(['', '26', '30', 'CALENDAR_DAYS', 'WORKING_DAYS']),
    noticeRecoveryResigned: z.boolean(),
    noticeRecoveryTerminated: z.boolean(),
    noticeRecoveryAbsconded: z.boolean(),
    leaveEncashmentBasis: z.enum(['', 'BASIC', 'BASIC_DA', 'GROSS']),
    leaveEncashmentDivisor: z.enum(['', '26', '30', 'CALENDAR_DAYS', 'WORKING_DAYS']),
    dueDateWorkingDays: z.coerce.number().int().min(0).max(60).nullable(),
  }),

  /* Invoicing. Blank LUT and bank fields save; issuing refuses on them. */
  invoicing: z.object({
    invoicePrefix: z.string().trim().toUpperCase().superRefine((v, ctx) => {
      const problem = prefixProblem(v);
      if (problem) ctx.addIssue({ code: 'custom', message: `Invoice prefix: ${problem}` });
    }),
    creditNotePrefix: z.string().trim().toUpperCase().superRefine((v, ctx) => {
      const problem = prefixProblem(v);
      if (problem) ctx.addIssue({ code: 'custom', message: `Credit note prefix: ${problem}` });
    }),
    lutArn: z.string().trim().toUpperCase().max(30).regex(/^$|^[A-Z0-9]{8,30}$/, 'The LUT ARN is 8–30 letters and digits.'),
    lutValidFrom: z.string().trim().refine((v) => v === '' || isValidDateKey(v), 'LUT valid-from must be a date (YYYY-MM-DD).'),
    lutValidTo: z.string().trim().refine((v) => v === '' || isValidDateKey(v), 'LUT valid-to must be a date (YYYY-MM-DD).'),
    bankAccountName: z.string().trim().max(160),
    bankName: z.string().trim().max(160),
    bankAccountNumber: z.string().trim().regex(/^$|^[0-9]{9,18}$/, 'Bank account number is 9–18 digits.'),
    bankIfsc: z.string().trim().toUpperCase().regex(/^$|^[A-Z]{4}0[A-Z0-9]{6}$/, 'IFSC is 11 characters: 4 letters, 0, then 6 letters or digits.'),
    bankBranch: z.string().trim().max(160),
    bankSwift: z.string().trim().toUpperCase().regex(/^$|^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/, 'SWIFT/BIC is 8 or 11 characters.'),
    invoiceFooterNote: z.string().trim().max(1000),
    /* Payment reminders. */
    financeEmail: z.string().trim().toLowerCase().max(200)
      .refine((v) => v === '' || isValidEmail(v), 'The finance mailbox must be a valid email address.'),
    reminderBeforeDueDays: dayList('Courtesy reminders before the due date', 1, 30, 3),
    reminderOverdueDays: dayList('Overdue reminders', 1, 365, 10),
    reminderRepeatEveryDays: z.number().int('Repeat interval must be a whole number of days.').min(0).max(90)
      .refine((v) => v === 0 || v >= 5, 'Repeat every 5 to 90 days, or 0 for no repeats.'),
    reminderStopAfterDays: z.number().int('Stop after a whole number of days overdue.').min(1, 'Stop after at least 1 day overdue.').max(365),
    reminderSendTimeIST: time24,
  }).refine((d) => d.invoicePrefix !== d.creditNotePrefix, {
    message: 'Invoices and credit notes need different prefixes; they are separate number series.',
    path: ['creditNotePrefix'],
  }).refine((d) => !d.lutValidFrom || !d.lutValidTo || d.lutValidFrom <= d.lutValidTo, {
    message: 'The LUT cannot end before it starts.',
    path: ['lutValidTo'],
  }).refine((d) => d.reminderOverdueDays.every((n) => n <= d.reminderStopAfterDays), {
    message: 'An overdue reminder cannot fall after the day reminders stop.',
    path: ['reminderOverdueDays'],
  }),

  general: z.object({
    language: z.string().max(20),
    timezone: z.string().max(80),
    dateFormat: z.enum(['YYYY-MM-DD', 'MM/DD/YYYY', 'DD/MM/YYYY']),
    timeFormat: z.enum(['12h', '24h']),
    sessionTimeoutMinutes: z.coerce.number().int().min(5).max(1440),
    maintenanceMode: z.boolean(),
    maintenanceMessage: z.string().max(1000).optional().default(''),
  }).refine((data) => !data.maintenanceMode || data.maintenanceMessage.trim().length > 0, {
    message: 'Provide a message to display to users when maintenance mode is enabled.',
    path: ['maintenanceMessage'],
  }),

  /*
   * Audit retention. The refusals live in `modules/audit/retention.js`; what
   * belongs HERE is only what the administrator must not be allowed to SAVE,
   * because a saved value that contradicts itself reads as a decision.
   *
   * Note what is deliberately NOT refused at this layer: an unset period saves
   * happily. A half-finished policy is a legitimate intermediate state — you
   * need the affected-rows preview before you can choose a period, and the
   * preview is only available once the section exists. The refusal belongs at
   * the point of ACTION, not the point of record.
   */
  auditRetention: z.object({
    // 0 means unset. It is not a period of zero days, and nothing treats it as one.
    retentionPeriodDays: z.coerce.number().int().min(0).max(36500),
    archivePolicy: z.enum(['', 'RETAIN_INDEFINITELY', 'ARCHIVE_THEN_DELETE', 'DELETE_AFTER_PERIOD']),
    archiveDestination: z.string().max(500).optional().default(''),
    categoryOverrides: z.array(z.object({
      // Checked against the real category keys below, not merely "a string".
      category: z.string().min(1).max(40),
      retentionPeriodDays: z.coerce.number().int().min(0).max(36500).optional().default(0),
      retainIndefinitely: z.boolean().optional().default(false),
      statutoryFloorDays: z.coerce.number().int().min(0).max(36500).optional().default(0),
      /* Who recorded the floor and on what basis. See the model. */
      floorSource: z.string().max(400).optional().default(''),
    })).max(40).optional().default([])
      .refine((list) => list.every((o) => !o.statutoryFloorDays || o.floorSource.trim()), {
        message: 'A statutory floor must record who determined it. A number with no source '
          + 'becomes law to whoever reads it next.',
      }),
    legalHoldActive: z.boolean().optional().default(false),
    legalHoldReason: z.string().max(1000).optional().default(''),
    exportRequiresReason: z.boolean().optional().default(false),
    exportMaxRows: z.coerce.number().int().min(0).max(50000).optional().default(0),
    policyConfirmedBy: z.string().max(150).optional().default(''),
    policyConfirmedAt: z.coerce.date().nullable().optional().default(null),
  })
    /*
     * Rule 9: the category keys are validated against RETENTION_CATEGORIES,
     * enumerated from its own source. A typo'd key would otherwise save fine
     * and then apply to nothing — an override that exists in the document,
     * appears in the UI, and silently governs no rows.
     */
    .refine((d) => d.categoryOverrides.every((o) => RETENTION_CATEGORY_KEYS.includes(o.category)), {
      message: `Each override must name a known retention category (${RETENTION_CATEGORY_KEYS.join(', ')}).`,
      path: ['categoryOverrides'],
    })
    .refine((d) => new Set(d.categoryOverrides.map((o) => o.category)).size === d.categoryOverrides.length, {
      message: 'A category may appear only once. Two overrides for one category have no defined precedence.',
      path: ['categoryOverrides'],
    })
    /*
     * A period BELOW a recorded statutory floor is the one thing that must not
     * be savable. Everything else here is an incomplete policy; this is a
     * policy that contradicts a legal minimum somebody has already recorded.
     */
    .refine((d) => d.categoryOverrides.every((o) => {
      const effective = o.retainIndefinitely ? Infinity : (o.retentionPeriodDays || d.retentionPeriodDays);
      return !o.statutoryFloorDays || !effective || effective >= o.statutoryFloorDays;
    }), {
      message: 'A category\'s retention period cannot be shorter than the statutory minimum recorded for it.',
      path: ['categoryOverrides'],
    })
    .refine((d) => !d.legalHoldActive || d.legalHoldReason.trim().length > 0, {
      message: 'Record why a legal hold is in place. An unexplained hold cannot be lifted safely by anyone else.',
      path: ['legalHoldReason'],
    })
    .refine((d) => d.archivePolicy !== 'ARCHIVE_THEN_DELETE' || d.archiveDestination.trim().length > 0, {
      message: 'Name the archive destination, or choose a policy that does not archive.',
      path: ['archiveDestination'],
    }),
};

const sectionParamSchema = {
  params: z.object({ section: z.enum(Object.keys(sectionSchemas)) }),
};

const controller = {
  get: asyncHandler(async (req, res) => {
    const settings = await service.getSettings({ fresh: true });
    return sendSuccess(res, { message: 'System settings retrieved.', data: settings });
  }),

  /**
   * The configuration any signed-in user is entitled to read.
   *
   * `GET /settings` requires `settings.manage`, so a normal employee cannot
   * read it. The client used to fall back to its own shipped defaults when that
   * 403 came back, which meant a Late Entries page showed a 15-minute grace
   * period while the configured value was 45 — plausible, wrong, and silent.
   * The rules that govern a person's own pay and time are therefore served
   * here rather than withheld.
   *
   * WHAT IS EXPOSED, and why: rules that determine an individual's own
   * attendance, leave entitlement and pay calculation. An employee is entitled
   * to know the grace period they are judged against, the overtime multiplier
   * applied to their hours, which days count as weekends, and their leave
   * quotas.
   *
   * WHAT STAYS PRIVILEGED, and why:
   *   - Anything about other people: nothing here is per-person, so the whole
   *     section qualifies only if it reveals organisational structure.
   *   - Anything about money at the organisation level: tax slabs, statutory
   *     rates, provident fund and insurance amounts, the tax withholding
   *     percentage. These describe the company's payroll configuration rather
   *     than one person's entitlement, and the payslip already tells an
   *     employee what was actually deducted from them.
   *   - Anything that is a security or governance control: sessionTimeoutMinutes,
   *     approvalLevelsRequired, requireMultiLevelPayrollApproval.
   *     Publishing a security parameter tells an attacker how the system is
   *     configured to resist them.
   *
   * DELIBERATELY OMITTED AS AMBIGUOUS, flagged rather than guessed:
   *   - `holidays`: employees plainly need the company holiday calendar, but
   *     the field also carries free-text names that have been used for internal
   *     scheduling notes. Needs a decision on whether the list is public.
   *   - `payFrequency` / `payDayOfMonth`: arguably an employee's own business,
   *     but they describe the disbursement schedule for the whole organisation.
   *   - `lopCalculationBasis` and `allowLossOfPayDeductions`: they govern an
   *     individual's deductions, but knowing the basis makes the org-level
   *     payroll policy inferable. Left out pending a decision.
   */
  getPublic: asyncHandler(async (req, res) => {
    const settings = await service.getSettings();
    const { attendanceRules, leaveRules, payrollRules, organization, theme, general } = settings;

    return sendSuccess(res, {
      message: 'Configuration retrieved.',
      data: {
        organization: {
          companyName: organization.companyName,
          logoUrl: organization.logoUrl,
          baseCurrency: organization.baseCurrency,
        },
        theme,
        general: {
          dateFormat: general.dateFormat,
          timeFormat: general.timeFormat,
          timezone: general.timezone,
          language: general.language,
          maintenanceMode: general.maintenanceMode,
          maintenanceMessage: general.maintenanceMessage,
        },

        // Rules governing the caller's own attendance and time.
        attendanceRules: {
          standardWorkHoursPerDay: attendanceRules.standardWorkHoursPerDay,
          shiftStartTime: attendanceRules.shiftStartTime,
          shiftEndTime: attendanceRules.shiftEndTime,
          gracePeriodMinutes: attendanceRules.gracePeriodMinutes,
          halfDayHoursThreshold: attendanceRules.halfDayHoursThreshold,
          overtimeThresholdHours: attendanceRules.overtimeThresholdHours,
          weekendDays: attendanceRules.weekendDays,
          defaultBreakDurationMinutes: attendanceRules.defaultBreakDurationMinutes,

          /*
           * Holiday DATES only — never the names.
           *
           * The working-day preview in the leave dialog has to know a day is a
           * holiday, or it under-counts and shows the user a different figure
           * from the one the server records on submit. It does not need to know
           * what the holiday is called, and the name field has been used for
           * internal scheduling notes, so it stays privileged.
           */
          holidays: (attendanceRules.holidays ?? []).map((holiday) => ({ date: holiday.date })),
        },

        // Leave entitlement. `leaveTypes` carries the quotas, notice periods and
        // colours the apply dialog and balance cards render; `approvalLevelsRequired`
        // is withheld as a governance control.
        leaveRules: {
          fiscalYearStart: leaveRules.fiscalYearStart,
          carryForwardFromYear: leaveRules.carryForwardFromYear ?? null,
          minServiceDaysForEligibility: leaveRules.minServiceDaysForEligibility,
          allowNegativeBalance: leaveRules.allowNegativeBalance,
          leaveTypes: leaveRules.leaveTypes,
        },

        // Only the two values needed to render one's own hours and pay
        // correctly: the currency symbol, and the overtime terms applied to the
        // caller's own worked hours. Tax slabs, statutory rates and deduction
        // amounts stay privileged.
        payrollRules: {
          currencySymbol: payrollRules.currencySymbol,
          standardWorkDaysPerMonth: payrollRules.standardWorkDaysPerMonth,
          overtimeRateMultiplier: payrollRules.overtimeRateMultiplier,
          overtimeThresholdHoursPerDay: payrollRules.overtimeThresholdHoursPerDay,
        },
      },
    });
  }),

  updateSection: asyncHandler(async (req, res) => {
    const { section } = req.params;
    const schema = sectionSchemas[section];
    if (!schema) throw ApiError.badRequest(`"${section}" is not a recognised settings section.`);

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      throw ApiError.unprocessable(
        'The submitted settings failed validation.',
        parsed.error.issues.map((issue) => ({ field: issue.path.join('.') || section, message: issueMessage(issue) }))
      );
    }

    /*
     * `fresh: true` matters. `getSettings()` serves a module-level cache with a
     * TTL, so the cheap read here could return a snapshot up to CACHE_TTL_MS
     * old and the diff would report changes against a value that was already
     * superseded — a wrong audit row rather than a missing one.
     */
    const before = await service.getSettings({ fresh: true });
    const updated = await service.updateSection(section, parsed.data, req.user.name);

    /*
     * Diffed WITHIN the section, not across it. A top-level diff would produce
     * `{ payrollRules: { from: {...30 keys}, to: {...30 keys} } }` — the whole
     * document dump that a field-level diff exists to avoid. Keys are prefixed
     * with the section so a row reads `payrollRules.overtimeMultiplier`, and so
     * redaction still matches on the last segment.
     */
    const sectionChanges = audit.diff(
      before?.[section] ?? {},
      updated?.[section] ?? {},
      Object.keys(parsed.data)
    );
    const changes = sectionChanges
      ? Object.fromEntries(Object.entries(sectionChanges).map(([key, value]) => [`${section}.${key}`, value]))
      : null;

    await audit.record(req, {
      action: 'settings.update',
      module: 'Settings',
      entityType: 'SystemSettings',
      entityId: section,
      description: changes
        ? `Updated the "${section}" settings section: ${Object.keys(changes).join(', ')}.`
        : `Saved the "${section}" settings section with no effective change.`,
      severity: 'warning',
      changes,
    });

    return sendSuccess(res, { message: 'Settings saved successfully.', data: updated });
  }),

  reset: asyncHandler(async (req, res) => {
    const before = await service.getSettings({ fresh: true });
    const settings = await service.resetToDefaults(req.user.name);

    /*
     * A reset discards configuration rather than editing it, so the useful
     * audit fact is WHICH SECTIONS held non-default values and were therefore
     * actually lost — not a before/after dump of every key in the document. A
     * reset on an already-default install and a reset that wipes six months of
     * payroll tuning are the same action and must not read the same.
     */
    const sections = Object.keys(settings ?? {}).filter(
      (key) => !['_id', '__v', 'key', 'createdAt', 'updatedAt', 'updatedByName'].includes(key)
    );
    const discarded = sections.filter(
      (key) => JSON.stringify(before?.[key]) !== JSON.stringify(settings?.[key])
    );

    await audit.record(req, {
      action: 'settings.reset',
      module: 'Settings',
      description: discarded.length
        ? `All system settings reset to factory defaults. Non-default configuration discarded from: ${discarded.join(', ')}.`
        : 'All system settings reset to factory defaults. Every section already held its default value.',
      severity: 'critical',
      // Section NAMES, not their contents: the row says what was lost without
      // becoming a copy of the configuration it describes.
      changes: { sectionsDiscarded: { from: discarded, to: [] } },
    });
    return sendSuccess(res, { message: 'All settings have been restored to their defaults.', data: settings });
  }),

  exportSettings: asyncHandler(async (req, res) => {
    const settings = await service.getSettings({ fresh: true });
    const { _id: _ignoredId, __v: _ignoredV, key: _ignoredKey, createdAt: _ignoredCreated, updatedAt: _ignoredUpdated, ...exportable } = settings;
    return sendSuccess(res, { message: 'Settings exported.', data: exportable });
  }),

  importSettings: asyncHandler(async (req, res) => {
    const payload = req.body?.settings ?? req.body;
    const issues = [];
    const accepted = {};

    // Validate every supplied section before writing any of them.
    for (const [section, schema] of Object.entries(sectionSchemas)) {
      if (payload[section] === undefined) continue;
      const parsed = schema.safeParse(payload[section]);
      if (!parsed.success) {
        parsed.error.issues.forEach((issue) =>
          issues.push({ field: `${section}.${issue.path.join('.')}`, message: issueMessage(issue) })
        );
      } else {
        accepted[section] = parsed.data;
      }
    }

    if (issues.length) {
      throw ApiError.unprocessable('The imported configuration failed validation. Nothing was changed.', issues);
    }
    if (!Object.keys(accepted).length) {
      throw ApiError.badRequest('The imported file did not contain any recognised settings sections.');
    }

    const before = await service.getSettings({ fresh: true });
    const updated = await service.replaceAll(accepted, req.user.name);

    // One flat, section-prefixed change set across every imported section, so
    // an import of four sections reads as a list of fields rather than four
    // opaque blobs.
    const changes = {};
    for (const section of Object.keys(accepted)) {
      const sectionChanges = audit.diff(
        before?.[section] ?? {},
        updated?.[section] ?? {},
        Object.keys(accepted[section] ?? {})
      );
      for (const [key, value] of Object.entries(sectionChanges ?? {})) {
        changes[`${section}.${key}`] = value;
      }
    }

    await audit.record(req, {
      action: 'settings.import',
      module: 'Settings',
      description: `Imported settings sections: ${Object.keys(accepted).join(', ')}. ${
        Object.keys(changes).length} field(s) changed.`,
      severity: 'critical',
      changes: Object.keys(changes).length ? changes : null,
    });

    return sendSuccess(res, { message: 'Settings imported successfully.', data: updated });
  }),

  defaults: asyncHandler(async (_req, res) =>
    sendSuccess(res, { message: 'Default settings retrieved.', data: DEFAULT_SETTINGS })
  ),
};

const router = Router();

router.get('/', requirePermissions(PERMISSIONS.SETTINGS_MANAGE), controller.get);
router.get('/defaults', requirePermissions(PERMISSIONS.SETTINGS_MANAGE), controller.defaults);
router.get('/export', requirePermissions(PERMISSIONS.SETTINGS_MANAGE), controller.exportSettings);
router.post('/import', requirePermissions(PERMISSIONS.SETTINGS_MANAGE), controller.importSettings);
router.post('/reset', requirePermissions(PERMISSIONS.SETTINGS_MANAGE), controller.reset);
router.put('/:section', requirePermissions(PERMISSIONS.SETTINGS_MANAGE), validate(sectionParamSchema), controller.updateSection);

export const publicSettingsHandler = controller.getPublic;
export default router;
