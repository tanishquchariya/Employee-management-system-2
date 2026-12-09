import React, { useEffect, useMemo, useRef } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, Clock, Info } from 'lucide-react';

import { todayKey } from '../../config/locale';
import { Dialog } from '../../components/ui/Dialog';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Button } from '../../components/ui/Button';
import { settingsService } from '../../services/settings.service';
import { leaveService, type LeaveRequestInput } from '../../services/leave.service';
import { queryKeys } from '../../lib/queryKeys';
import { calculateWorkingDays } from '../../utils/leaveEngine';
import { DataLoadError } from '../../components/common/StateView';
import { useEmployeeOptions } from '../shared/useEmployeeOptions';
import { useAuth } from '../../context/AuthContext';
import { formatDays } from '../../utils/attendanceFormat';
import { carrySummary } from './leaveCarry';

const leaveSchema = z.object({
  leaveType: z.string().min(1, 'Choose a leave type.'),
  startDate: z.string().min(1, 'Choose the first day of leave.'),
  endDate: z.string().min(1, 'Choose the last day of leave.'),
  halfDay: z.enum(['None', 'First Half', 'Second Half']),
  reason: z.string().trim().min(5, 'Give a reason of at least 5 characters.').max(1000, 'Keep the reason under 1000 characters.'),
  emergencyContact: z.string().max(200).optional(),
  delegateEmployeeId: z.string().optional(),
  documentName: z.string().max(200).optional(),
}).refine((d) => !d.startDate || !d.endDate || d.endDate >= d.startDate, {
  message: 'The last day cannot be before the first day.',
  path: ['endDate'],
});

export type LeaveFormData = z.infer<typeof leaveSchema>;

interface ApplyLeaveDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (data: LeaveRequestInput) => Promise<void>;
  isLoading?: boolean;
}

const EMPTY: LeaveFormData = {
  leaveType: '',
  startDate: '',
  endDate: '',
  halfDay: 'None',
  reason: '',
  emergencyContact: '',
  delegateEmployeeId: '',
  documentName: '',
};

/**
 * The leave application form. The working-day figure is a preview from the
 * configured weekends and holidays; the server recounts it, and checks notice,
 * eligibility, overlap and balance, when the request is submitted.
 */
export const ApplyLeaveDialog: React.FC<ApplyLeaveDialogProps> = ({
  isOpen,
  onClose,
  onSubmit,
  isLoading,
}) => {
  const { currentUser } = useAuth();
  const { data: employees = [], isError: loadFailed, refetch: retryLoad } = useEmployeeOptions(
    {},
    { enabled: isOpen }
  );

  const { data: settings } = useQuery({
    queryKey: queryKeys.settings.system(),
    queryFn: () => settingsService.getSettings(),
    enabled: isOpen,
  });

  const leaveRules = settings?.leaveRules;
  const attendanceRules = settings?.attendanceRules;

  const {
    register,
    handleSubmit,
    setValue,
    control,
    formState: { errors },
    reset,
  } = useForm<LeaveFormData>({
    resolver: zodResolver(leaveSchema),
    defaultValues: EMPTY,
  });

  const startDate = useWatch({ control, name: 'startDate' });
  const endDate = useWatch({ control, name: 'endDate' });
  const halfDay = useWatch({ control, name: 'halfDay' });
  const leaveType = useWatch({ control, name: 'leaveType' });

  const startYear = Number((startDate || todayKey()).slice(0, 4));
  // A request across 31 December is charged to each year's balance, so the second year is read too.
  const endYear = endDate && endDate >= (startDate || '') ? Number(endDate.slice(0, 4)) : startYear;
  const { data: balances = [] } = useQuery({
    queryKey: [...queryKeys.leave.balances(currentUser?.employeeId ?? undefined), startYear],
    queryFn: () => leaveService.getLeaveBalances(undefined, startYear),
    enabled: isOpen && Boolean(currentUser?.employeeId),
  });
  const { data: endYearBalances = [] } = useQuery({
    queryKey: [...queryKeys.leave.balances(currentUser?.employeeId ?? undefined), endYear],
    queryFn: () => leaveService.getLeaveBalances(undefined, endYear),
    enabled: isOpen && Boolean(currentUser?.employeeId) && endYear !== startYear,
  });

  // A half day is one date: keep the last day equal to the first.
  useEffect(() => {
    if (halfDay !== 'None' && startDate && endDate !== startDate) setValue('endDate', startDate);
  }, [halfDay, startDate, endDate, setValue]);

  // Reset only when the dialog opens, so a settings refetch never wipes what was typed.
  const wasOpenRef = useRef(false);
  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    wasOpenRef.current = isOpen;
    if (justOpened) reset(EMPTY);
  }, [isOpen, reset]);

  const selectedRule = (leaveRules?.leaveTypes || []).find((t) => t.code === leaveType || t.name === leaveType);
  const selectedBalance = selectedRule ? balances.find((b) => b.leaveType === selectedRule.code) : undefined;

  const previewDays = useMemo(() => {
    if (!startDate || !endDate || endDate < startDate) return null;
    const holidays = (attendanceRules?.holidays || []).map((h) => h.date);
    const weekendDays = attendanceRules?.weekendDays || ['Saturday', 'Sunday'];
    // A half day on a weekend or holiday consumes nothing, as the server counts it.
    const fullDays = calculateWorkingDays({ startDate, endDate, halfDay: 'None', weekendDays, holidays });
    return halfDay !== 'None' ? fullDays * 0.5 : fullDays;
  }, [startDate, endDate, halfDay, attendanceRules]);

  // Working days per calendar leave year (the server stores the same split).
  const previewSplit = useMemo(() => {
    if (!startDate || !endDate || endDate < startDate || startYear === endYear) return null;
    const holidays = (attendanceRules?.holidays || []).map((h) => h.date);
    const weekendDays = attendanceRules?.weekendDays || ['Saturday', 'Sunday'];
    const split: { year: number; days: number }[] = [];
    for (let year = startYear; year <= endYear; year += 1) {
      const from = year === startYear ? startDate : `${year}-01-01`;
      const to = year === endYear ? endDate : `${year}-12-31`;
      const days = calculateWorkingDays({ startDate: from, endDate: to, halfDay: 'None', weekendDays, holidays });
      if (days > 0) split.push({ year, days });
    }
    return split;
  }, [startDate, endDate, startYear, endYear, attendanceRules]);

  // Starting before today is allowed; the approver sees it flagged with the notice rule it skipped.
  const backDated = Boolean(startDate) && startDate < todayKey();

  const handleFormSubmit = async (data: LeaveFormData) => {
    try {
      await onSubmit({
        leaveType: selectedRule?.code ?? data.leaveType,
        startDate: data.startDate,
        endDate: data.halfDay !== 'None' ? data.startDate : data.endDate,
        halfDay: data.halfDay,
        reason: data.reason,
        emergencyContact: data.emergencyContact,
        delegateEmployeeId: data.delegateEmployeeId || undefined,
        documentName: data.documentName,
      });
      onClose();
    } catch {
      // The page shows the server's reason; the form stays open with what was entered.
    }
  };

  const leaveOptions = (leaveRules?.leaveTypes || []).map((lt) => ({
    value: lt.code,
    label: `${lt.name} (Quota: ${lt.annualQuotaDays} Days${lt.isPaid ? '' : ' - Unpaid'})`,
  }));

  const delegateOptions = [
    { value: '', label: 'No handover' },
    ...employees
      .filter((e) => e.id !== currentUser?.employeeId)
      .map((e) => ({ value: e.id, label: e.department?.name ? `${e.name} (${e.department.name})` : e.name })),
  ];

  // Unpaid with no quota (Loss of Pay) is taken unpaid; it has no balance to run out of.
  const unpaidNoQuota = Boolean(selectedRule && !selectedRule.isPaid && !(selectedRule.annualQuotaDays > 0));
  const balanceFor = (year: number) => (selectedRule
    ? (year === startYear ? balances : endYearBalances).find((b) => b.leaveType === selectedRule.code)
    : undefined);
  const shortYears = !unpaidNoQuota && !leaveRules?.allowNegativeBalance && previewSplit
    ? previewSplit.filter((entry) => {
      const balance = balanceFor(entry.year);
      return Boolean(balance && entry.days > balance.remainingDays);
    }).map((entry) => entry.year)
    : [];
  const insufficient = previewSplit
    ? shortYears.length > 0
    : Boolean(
      !unpaidNoQuota && selectedBalance && previewDays !== null && !leaveRules?.allowNegativeBalance && previewDays > selectedBalance.remainingDays
    );

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title="Apply For Leave"
      description="Your request goes to your reporting manager for a decision."
      maxWidth="lg"
    >
      <DataLoadError show={loadFailed} what="The employee list for handover" onRetry={() => { void retryLoad(); }} className="mb-4" />
      <form onSubmit={handleSubmit(handleFormSubmit)} className="space-y-4 py-2" noValidate>
        <Select
          label="Leave Category"
          options={leaveOptions}
          placeholder={leaveOptions.length ? 'Choose a leave type…' : leaveRules ? 'No leave types are configured' : 'Loading leave types…'}
          {...register('leaveType')}
          error={errors.leaveType?.message}
        />

        {selectedRule && (
          <div className="p-3 rounded-lg border bg-muted/30 text-xs text-muted-foreground space-y-1" aria-live="polite">
            <p className="flex items-center gap-2">
              <Info className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              {unpaidNoQuota
                ? <span>Unpaid leave: no balance is used; these working days are deducted from pay (loss of pay).</span>
                : selectedBalance
                ? <span><strong className="text-foreground">{formatDays(selectedBalance.remainingDays)}</strong> left of {formatDays(selectedBalance.totalDays)} in {startYear}{selectedBalance.pendingDays ? ` (${formatDays(selectedBalance.pendingDays)} awaiting approval)` : ''}.</span>
                : <span>Balance not available.</span>}
            </p>
            {!unpaidNoQuota && selectedBalance && carrySummary(selectedBalance)?.tone === 'warning' && (
              <p className="pl-6 text-amber-700 dark:text-amber-400">{carrySummary(selectedBalance)?.text}. {carrySummary(selectedBalance)?.hint}</p>
            )}
            {selectedRule.advanceNoticeDays > 0 && (
              <p className="flex items-center gap-2">
                <Clock className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                Needs {selectedRule.advanceNoticeDays} day(s) of notice before the first day.
              </p>
            )}
            {selectedRule.requireMedicalCertificate && (
              <p className="flex items-center gap-2 text-amber-800 dark:text-amber-300">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                A medical certificate is required: enter the document name below.
              </p>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Input
            label="Start Date"
            type="date"
            {...register('startDate')}
            error={errors.startDate?.message}
          />
          <Input
            label="End Date"
            type="date"
            min={startDate || undefined}
            {...register('endDate')}
            disabled={halfDay !== 'None'}
            helperText={halfDay !== 'None' ? 'A half day is a single date.' : undefined}
            error={errors.endDate?.message}
          />
          <Select
            label="Duration Shift"
            options={[
              { value: 'None', label: 'Full day(s)' },
              { value: 'First Half', label: 'First half (morning)' },
              { value: 'Second Half', label: 'Second half (afternoon)' },
            ]}
            {...register('halfDay')}
            error={errors.halfDay?.message}
          />
        </div>

        <div
          className={`p-3 rounded-lg border text-xs ${previewDays === 0 || insufficient ? 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200' : 'bg-muted/30 text-muted-foreground'}`}
          aria-live="polite"
        >
          {previewDays === null
            ? 'Choose the dates to see how many working days this uses.'
            : previewDays === 0
              ? 'These dates are all weekends or holidays, so no leave is needed.'
              : (
                <>
                  Uses <strong className="text-foreground">{formatDays(previewDays)}</strong> (working days, excluding weekends and holidays).
                  {previewSplit && previewSplit.length > 1 && (
                    <span className="block mt-1" data-testid="leave-year-split">
                      Spans two leave years, each charged to its own balance:{' '}
                      {previewSplit.map((entry, i) => {
                        const balance = unpaidNoQuota ? undefined : balanceFor(entry.year);
                        return (
                          <span key={entry.year}>
                            {i > 0 ? '; ' : ''}
                            <strong className="text-foreground">{formatDays(entry.days)} in {entry.year}</strong>
                            {balance ? ` (${formatDays(balance.remainingDays)} left)` : ''}
                          </span>
                        );
                      })}.
                    </span>
                  )}
                  {insufficient && (shortYears.length
                    ? ` That is more than your remaining balance for ${shortYears.join(' and ')}.`
                    : ' That is more than your remaining balance.')}
                </>
              )}
        </div>

        {backDated && (
          <div
            role="note"
            className="p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2"
            data-testid="leave-back-dated-note"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              This leave has already started, so the request is back-dated. You can still submit it; your approver will see it flagged
              {selectedRule && selectedRule.advanceNoticeDays > 0
                ? ` (${selectedRule.name} needs ${selectedRule.advanceNoticeDays} ${selectedRule.advanceNoticeDays === 1 ? "day's" : "days'"} notice).`
                : '.'}
            </span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Select
            label="Work Handover / Delegate"
            options={delegateOptions}
            {...register('delegateEmployeeId')}
            error={errors.delegateEmployeeId?.message}
          />
          <Input
            label="Emergency Contact Phone"
            type="tel"
            placeholder="+91 mobile number"
            {...register('emergencyContact')}
          />
        </div>

        <Input
          label={selectedRule?.requireMedicalCertificate ? 'Medical Certificate (document name)' : 'Attachment Document Name (Optional)'}
          placeholder="e.g. Medical_Certificate.pdf"
          {...register('documentName')}
        />

        <div className="space-y-1.5">
          <label htmlFor="leave-reason" className="block text-xs font-semibold uppercase tracking-wider text-foreground/90">
            Reason for Leave
          </label>
          <textarea
            id="leave-reason"
            rows={3}
            maxLength={1000}
            aria-invalid={Boolean(errors.reason)}
            aria-describedby={errors.reason ? 'leave-reason-error' : undefined}
            className="w-full rounded-md border border-input bg-background p-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            placeholder="Brief context for your manager"
            {...register('reason')}
          />
          {errors.reason && (
            <p id="leave-reason-error" className="text-xs text-destructive font-medium">{errors.reason.message}</p>
          )}
        </div>

        <div className="flex items-center justify-end gap-3 pt-4 border-t">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" isLoading={isLoading} disabled={isLoading}>
            Submit Leave Request
          </Button>
        </div>
      </form>
    </Dialog>
  );
};
