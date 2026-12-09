import mongoose from 'mongoose';
import { toJSONPlugin } from './plugins.js';
import { DEFAULT_SETTINGS } from '../modules/settings/settings.defaults.js';

/**
 * Single-document collection holding all tenant configuration. Every rules
 * engine (attendance, leave, payroll) reads from here, so changing a rule in the
 * Settings UI immediately changes calculation behaviour with no redeploy.
 */
const settingsSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'SYSTEM', unique: true, immutable: true },

    organization: {
      companyName: { type: String, default: 'Alkhomasi Software Pvt. Ltd.' },
      legalName: { type: String, default: '' },
      taxId: { type: String, default: '' },
      registrationNumber: { type: String, default: '' },
      // Employer statutory registrations. Blank by default — HR populates them.
      tan: { type: String, default: '' },
      gstin: { type: String, default: '' },
      pfEstablishmentCode: { type: String, default: '' },
      esicEstablishmentCode: { type: String, default: '' },
      website: { type: String, default: '' },
      primaryEmail: { type: String, default: '' },
      primaryPhone: { type: String, default: '' },
      address: { type: String, default: '' },
      city: { type: String, default: '' },
      state: { type: String, default: '' },
      zipCode: { type: String, default: '' },
      country: { type: String, default: '' },
      fiscalYearStartMonth: { type: String, default: 'April' },
      baseCurrency: { type: String, default: 'INR' },
      logoUrl: { type: String, default: '' },
    },

    theme: {
      mode: { type: String, enum: ['light', 'dark', 'system'], default: 'system' },
      accentColor: { type: String, enum: ['blue', 'emerald', 'indigo', 'rose', 'violet'], default: 'indigo' },
      density: { type: String, enum: ['comfortable', 'compact', 'spacious'], default: 'comfortable' },
      showCompanyLogo: { type: Boolean, default: true },
      enableAnimations: { type: Boolean, default: true },
      sidebarCollapsedByDefault: { type: Boolean, default: false },
    },

    notifications: {
      emailEnabled: { type: Boolean, default: true },
      smsEnabled: { type: Boolean, default: false },
      pushEnabled: { type: Boolean, default: true },
      slackWebhookEnabled: { type: Boolean, default: false },
      slackWebhookUrl: { type: String, default: '' },
      digestFrequency: { type: String, enum: ['instant', 'daily', 'weekly'], default: 'daily' },
      alertCategories: {
        onboarding: { type: Boolean, default: true },
        leaveRequests: { type: Boolean, default: true },
        payrollDisbursement: { type: Boolean, default: true },
        attendanceExceptions: { type: Boolean, default: true },
        performanceAppraisals: { type: Boolean, default: true },
        systemSecurity: { type: Boolean, default: true },
      },
    },

    emailTemplates: {
      type: [
        {
          _id: false,
          id: String,
          name: String,
          code: String,
          category: { type: String, enum: ['Onboarding', 'Payroll', 'Leave', 'Performance', 'Security'] },
          subject: String,
          body: String,
          variables: [String],
          lastModified: String,
        },
      ],
      default: [],
    },

    /*
     * The attendance overtime multiplier migration 023 discarded (it kept the
     * payroll one), so `--revert` can restore it. Absent unless 023 removed a value.
     */
    overtimeMultiplierMigrationBackup: { type: Number, default: undefined, select: false },

    attendanceRules: {
      standardWorkHoursPerDay: { type: Number, default: 8, min: 1, max: 24 },
      shiftStartTime: { type: String, default: '09:00' },
      shiftEndTime: { type: String, default: '17:00' },
      gracePeriodMinutes: { type: Number, default: 15, min: 0, max: 180 },
      halfDayHoursThreshold: { type: Number, default: 4, min: 0 },
      overtimeThresholdHours: { type: Number, default: 8, min: 0 },
      // No overtime multiplier here: payrollRules.overtimeRateMultiplier is the single source (migration 023).
      weekendDays: { type: [String], default: ['Saturday', 'Sunday'] },
      // autoClockOutEnabled / autoClockOutTime / requireGeofencing /
      // allowedIpSubnet were removed: they validated, persisted and rendered,
      // and nothing ever read them. Auto clock-out needs a scheduler and
      // geofencing needs client location capture; neither exists yet.
      defaultBreakDurationMinutes: { type: Number, default: 60, min: 0 },
      holidays: { type: [{ _id: false, id: String, name: String, date: String }], default: [] },
    },

    payrollRules: {
      // Monthly only (API validation + migration 024); the enum stays broad so a not-yet-migrated document still saves.
      payFrequency: { type: String, enum: ['Monthly', 'Semi-Monthly', 'Bi-Weekly', 'Weekly'], default: 'Monthly' },
      payDayOfMonth: { type: Number, default: 28, min: 1, max: 31 },
      /*
       * The symbol comes from the settings defaults, which is the single
       * source for it. This said `default: '$'` — on an India-only build
       * whose defaults file sets '₹' and comments that a '$' against an INR
       * base currency labels every figure in the application with the wrong
       * unit. A settings document written without this path (an older
       * document, a partial write, a test fixture) took the schema default,
       * so the one place that could disagree with the single source was the
       * one place nobody looks.
       */
      currencySymbol: { type: String, default: () => DEFAULT_SETTINGS.payrollRules.currencySymbol },
      standardWorkDaysPerMonth: { type: Number, default: 22, min: 1, max: 31 },
      taxWithholdingPercentage: { type: Number, default: 18, min: 0, max: 100 },
      /*
       * Null until the organisation sets it. `min: 50` is the statutory floor
       * (basic + DA + retaining allowance at no less than 50% of total
       * remuneration under the Labour Codes) — mongoose skips range validators
       * for null, so "unset" and "below the floor" stay different states: one
       * refuses at the point of use, the other is rejected on write.
       */
      basicPercentOfCTC: { type: Number, default: null, min: 50, max: 100 },

      taxSlabs: {
        type: [
          {
            _id: false,
            id: String,
            tierName: String,
            minIncome: Number,
            maxIncome: { type: Number, default: null },
            taxRatePercent: Number,
          },
        ],
        default: [],
      },
      /*
       * The statutory `providentFundRate` scalar has been removed: PF rates and
       * the wage ceiling are law and live in the dated statutory config, where
       * an HR administrator cannot edit them through a form.
       *
       * This is the policy that remains — whether to contribute above the
       * ceiling. Empty means unset, and the engine refuses rather than
       * defaulting, because the choice changes real money.
       */
      pfContributionBasis: { type: String, enum: ['', 'CEILING', 'FULL_BASIC'], default: '' },
      healthInsuranceDeduction: { type: Number, default: 250, min: 0 },
      overtimeRateMultiplier: { type: Number, default: 1.5, min: 1 },
      overtimeThresholdHoursPerDay: { type: Number, default: 8, min: 0 },
      lopCalculationBasis: { type: String, enum: ['WorkingDays', 'CalendarDays', 'FixedBase'], default: 'WorkingDays' },
      allowLossOfPayDeductions: { type: Boolean, default: true },
      bonusPayoutMonth: { type: String, default: 'December' },
      directDepositCutoffDays: { type: Number, default: 3, min: 0 },
      autoGeneratePayslipPdf: { type: Boolean, default: true },
      requireMultiLevelPayrollApproval: { type: Boolean, default: false },
    },

    leaveRules: {
      // Leave years are calendar years; the value is informational and fixed.
      fiscalYearStart: { type: String, default: 'January' },
      // First leave year with recorded opening carry-forward balances; null = not set up.
      carryForwardFromYear: { type: Number, default: null, min: 2000, max: 2100 },
      minServiceDaysForEligibility: { type: Number, default: 90, min: 0 },
      allowNegativeBalance: { type: Boolean, default: false },
      // Single-tier is the configured policy, so the schema default matches
      // settings.defaults.js. Two levels remain reachable through the API for
      // organisations that need them, but the app never selects that.
      approvalLevelsRequired: { type: Number, default: 1, min: 1, max: 2 },
      leaveTypes: {
        type: [
          {
            _id: false,
            id: String,
            name: String,
            code: String,
            annualQuotaDays: Number,
            carryForwardLimitDays: Number,
            advanceNoticeDays: Number,
            isPaid: Boolean,
            allowEncashment: Boolean,
            requireMedicalCertificate: Boolean,
            color: String,
          },
        ],
        default: [],
      },
    },

    /* Full & Final policy; '' / null means not set and is refused at finalise. */
    fnfRules: {
      noticePeriodDefaultDays: { type: Number, default: null, min: 0, max: 365 },
      noticeServedDayCount: { type: String, enum: ['', 'CALENDAR_INCLUSIVE', 'CALENDAR_EXCLUSIVE'], default: '' },
      noticeRecoveryBasis: { type: String, enum: ['', 'BASIC', 'BASIC_DA', 'GROSS'], default: '' },
      noticeRecoveryDivisor: { type: String, enum: ['', '26', '30', 'CALENDAR_DAYS', 'WORKING_DAYS'], default: '' },
      noticeRecoveryResigned: { type: Boolean, default: true },
      noticeRecoveryTerminated: { type: Boolean, default: false },
      noticeRecoveryAbsconded: { type: Boolean, default: true },
      leaveEncashmentBasis: { type: String, enum: ['', 'BASIC', 'BASIC_DA', 'GROSS'], default: '' },
      leaveEncashmentDivisor: { type: String, enum: ['', '26', '30', 'CALENDAR_DAYS', 'WORKING_DAYS'], default: '' },
      dueDateWorkingDays: { type: Number, default: 2, min: 0, max: 60 },
    },

    invoicing: {
      invoicePrefix: { type: String, default: 'AK' },
      creditNotePrefix: { type: String, default: 'AK/CN' },
      lutArn: { type: String, default: '' },
      lutValidFrom: { type: String, default: '' },
      lutValidTo: { type: String, default: '' },
      bankAccountName: { type: String, default: '' },
      bankName: { type: String, default: '' },
      bankAccountNumber: { type: String, default: '' },
      bankIfsc: { type: String, default: '' },
      bankBranch: { type: String, default: '' },
      bankSwift: { type: String, default: '' },
      invoiceFooterNote: { type: String, default: '' },
      financeEmail: { type: String, default: '' },
      reminderBeforeDueDays: { type: [Number], default: () => [3] },
      reminderOverdueDays: { type: [Number], default: () => [1, 7, 15, 30] },
      reminderRepeatEveryDays: { type: Number, default: 15 },
      reminderStopAfterDays: { type: Number, default: 90 },
      reminderSendTimeIST: { type: String, default: '09:00' },
    },

    general: {
      // India-only deployment: these schema-level fallbacks are what a settings
      // document created outside the defaults file would inherit, so they must
      // not be the old US values.
      language: { type: String, default: 'en-IN' },
      timezone: { type: String, default: 'Asia/Kolkata' },
      dateFormat: { type: String, enum: ['YYYY-MM-DD', 'MM/DD/YYYY', 'DD/MM/YYYY'], default: 'DD/MM/YYYY' },
      timeFormat: { type: String, enum: ['12h', '24h'], default: '12h' },
      sessionTimeoutMinutes: { type: Number, default: 60, min: 5, max: 1440 },
      /*
       * `auditLogLevel` has been REMOVED.
       *
       * It had an enum, a zod schema on both sides, a form control on the
       * General Config tab and an entry in the settings parity list — and no
       * consumer anywhere. Nothing in `audit.service.js` or any other module
       * read it, so setting it to "Detailed" did not widen coverage and setting
       * it to "Minimal" did not narrow it. A control that does nothing is worse
       * than an absent one: it is read as a statement about how the system is
       * configured.
       *
       * Not wired up, deliberately. "Minimal" would be a supported way to drop
       * rows from an append-only compliance trail designed so that coverage
       * cannot be reduced. The per-category retention controls in
       * `auditRetention` are the honest version of what this dial reached for.
       */
      maintenanceMode: { type: Boolean, default: false },
      maintenanceMessage: { type: String, default: '' },
    },

    /*
     * Audit retention. UNSET AND REFUSING, on the `pfContributionBasis`
     * precedent — see `modules/audit/retention.js` for the full reasoning.
     *
     * `retentionPeriodDays: 0` means "not set", not "zero days". A plausible
     * default here would, the day anyone implements a purge, silently destroy
     * every audit row older than that number — and an absence cannot be
     * recomputed the way a wrong deduction can.
     */
    auditRetention: {
      retentionPeriodDays: { type: Number, default: 0, min: 0, max: 36500 },
      archivePolicy: {
        type: String,
        enum: ['', 'RETAIN_INDEFINITELY', 'ARCHIVE_THEN_DELETE', 'DELETE_AFTER_PERIOD'],
        default: '',
      },
      archiveDestination: { type: String, default: '' },
      /*
       * Per category, because a failed sign-in and a payroll approval do not
       * have the same useful life or the same statutory floor.
       */
      categoryOverrides: {
        type: [
          {
            _id: false,
            category: { type: String, required: true },
            retentionPeriodDays: { type: Number, default: 0, min: 0, max: 36500 },
            retainIndefinitely: { type: Boolean, default: false },
            /*
             * The statutory minimum. Unset, because it is a legal
             * determination and not something this software may guess.
             */
            statutoryFloorDays: { type: Number, default: 0, min: 0, max: 36500 },
            /*
             * WHO RECORDED THIS FLOOR, AND ON WHAT BASIS.
             *
             * A number without provenance becomes law to whoever reads it next. Every
             * statutory floor in this system was recorded by a PERSON, and the one
             * currently in the defaults was recorded by the operator pending confirmation
             * with their accountant — which is a materially different claim from "the
             * statute says 2,920 days", and the difference has to survive into every
             * screen and every refusal that quotes the number.
             *
             * `assertPurgeAllowed` refuses a floor carrying no source, so an unattributed
             * number cannot govern a deletion.
             */
            floorSource: { type: String, default: '', maxlength: 400 },
          },
        ],
        default: () => [],
      },
      /* Organisation-wide hold. Nothing sets it yet; the gate already honours it. */
      legalHoldActive: { type: Boolean, default: false },
      legalHoldReason: { type: String, default: '' },
      /* Export controls. Both are ENFORCED on the export route — see §4. */
      exportRequiresReason: { type: Boolean, default: false },
      exportMaxRows: { type: Number, default: 0, min: 0, max: 50000 },
      /* Who accepted the policy, so the trail says a person chose it. */
      policyConfirmedBy: { type: String, default: '' },
      policyConfirmedAt: { type: Date, default: null },
    },

    updatedByName: { type: String, default: 'System' },
  },
  { timestamps: true, minimize: false }
);

settingsSchema.plugin(toJSONPlugin);

export const SystemSettings = mongoose.model('SystemSettings', settingsSchema);
export default SystemSettings;
