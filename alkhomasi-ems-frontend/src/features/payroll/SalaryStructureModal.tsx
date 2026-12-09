import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { SalaryStructure, SALARY_REVISION_REASONS, type SalaryRevisionReason } from '../../types/payroll';
import { Dialog } from '../../components/ui/Dialog';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { formatCurrency } from '../../lib/utils';
import { payrollService } from '../../services/payroll.service';
import { queryKeys } from '../../lib/queryKeys';
import { todayKey } from '../../config/locale';

/** Who a new structure is for (no structure exists yet). */
export interface NewStructureFor {
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  designation?: string;
  departmentName?: string;
}

interface SalaryStructureModalProps {
  /** The structure being revised, or null with `newFor` to create one. */
  structure: SalaryStructure | null;
  newFor?: NewStructureFor | null;
  isOpen: boolean;
  onClose: () => void;
  onSave: (updated: Partial<SalaryStructure>) => void;
  isSaving?: boolean;
}

type MoneyField = 'annualCTC' | 'hra' | 'transportAllowance' | 'medicalAllowance' | 'specialAllowance' | 'healthInsuranceMonthly';
const MONEY_FIELDS: MoneyField[] = ['annualCTC', 'hra', 'transportAllowance', 'medicalAllowance', 'specialAllowance', 'healthInsuranceMonthly'];

const text = (n: number | null | undefined) => (n == null ? '' : String(n));
const num = (v: string) => (v.trim() === '' ? null : Number(v));

/** Inline validation for the form, by field; empty when it can be saved. */
export function validateStructureForm(
  values: Record<MoneyField, string> & { dearnessAllowance: string; effectiveDate: string; reason: string },
  { ctcChanged }: { ctcChanged: boolean }
): Partial<Record<MoneyField | 'dearnessAllowance' | 'effectiveDate' | 'reason', string>> {
  const errors: Partial<Record<MoneyField | 'dearnessAllowance' | 'effectiveDate' | 'reason', string>> = {};
  const ctc = num(values.annualCTC);
  if (ctc == null) errors.annualCTC = 'Enter the annual CTC.';
  else if (!Number.isFinite(ctc) || ctc <= 0) errors.annualCTC = 'Annual CTC must be greater than zero.';
  else if (ctc > 100_000_000) errors.annualCTC = 'Annual CTC cannot exceed ₹10,00,00,000.';
  for (const field of MONEY_FIELDS.filter((f) => f !== 'annualCTC')) {
    const v = num(values[field]);
    if (v != null && (!Number.isFinite(v) || v < 0)) errors[field] = 'Enter zero or a positive amount.';
  }
  const da = num(values.dearnessAllowance);
  if (da != null && (!Number.isFinite(da) || da < 0)) errors.dearnessAllowance = 'Enter zero or a positive amount, or leave blank.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(values.effectiveDate)) errors.effectiveDate = 'Choose the date the structure takes effect.';
  if (ctcChanged && !values.reason) errors.reason = 'Choose why the CTC is changing; it is recorded in the salary history.';
  return errors;
}

export const SalaryStructureModal: React.FC<SalaryStructureModalProps> = ({
  structure,
  newFor = null,
  isOpen,
  onClose,
  onSave,
  isSaving = false,
}) => {
  /*
   * The configured basic-of-CTC policy, from the payroll endpoint (the
   * settings document itself needs settings.manage, which payroll staff do not
   * hold). The modal displays what it yields; it does not own it or send it.
   */
  const {
    data: policy,
    isError: policyFailed,
    refetch: refetchPolicy,
  } = useQuery({
    queryKey: [...queryKeys.payroll.all, 'structure-policy'],
    queryFn: () => payrollService.getStructurePolicy(),
    enabled: isOpen,
    staleTime: 5 * 60_000,
  });

  const person = structure ?? newFor;
  const [values, setValues] = useState<Record<MoneyField, string>>(() => Object.fromEntries(MONEY_FIELDS.map((f) => [f, ''])) as Record<MoneyField, string>);
  // Text, so blank ("not recorded") stays distinct from an entered 0.
  const [dearnessAllowanceText, setDearnessAllowanceText] = useState<string>('');
  const [effectiveDate, setEffectiveDate] = useState<string>(todayKey());
  const [reason, setReason] = useState<SalaryRevisionReason | ''>('');
  const [submitted, setSubmitted] = useState(false);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);

  if (person && person.employeeId !== loadedFor) {
    setLoadedFor(person.employeeId);
    setValues({
      annualCTC: text(structure?.annualCTC),
      hra: text(structure?.hra),
      transportAllowance: text(structure?.transportAllowance),
      medicalAllowance: text(structure?.medicalAllowance),
      specialAllowance: text(structure?.specialAllowance),
      healthInsuranceMonthly: text(structure?.healthInsuranceMonthly),
    });
    setDearnessAllowanceText(text(structure?.dearnessAllowance));
    setEffectiveDate(todayKey());
    setReason('');
    setSubmitted(false);
  }

  if (!person) return null;

  const annualCTC = num(values.annualCTC) ?? 0;
  const ctcChanged = !structure || Number(structure.annualCTC) !== annualCTC;
  const errors = validateStructureForm(
    { ...values, dearnessAllowance: dearnessAllowanceText, effectiveDate, reason },
    { ctcChanged: Boolean(structure) && ctcChanged }
  );
  const show = (field: keyof typeof errors) => (submitted ? errors[field] : undefined);

  /*
   * Basic is not decided or sent here: the server derives it from
   * `payrollRules.basicPercentOfCTC` and refuses while that is unset.
   */
  const basicPercent = policy?.basicPercentOfCTC ?? null;
  const derivedMonthlyBasic =
    basicPercent == null ? null : Math.round(((annualCTC / 12) * (basicPercent / 100)) * 100) / 100;

  const amount = (f: MoneyField) => num(values[f]) ?? 0;
  const dearnessAllowance = num(dearnessAllowanceText);
  const calculatedMonthlyGross = (derivedMonthlyBasic ?? 0) + amount('hra') + amount('transportAllowance')
    + amount('medicalAllowance') + amount('specialAllowance') + (dearnessAllowance ?? 0);
  const monthlyCtc = annualCTC / 12;
  const exceedsCtc = derivedMonthlyBasic != null && calculatedMonthlyGross > monthlyCtc + 0.5;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (Object.keys(errors).length) return;
    // `providentFundPercent` and the legacy tax rate are not sent: PF and TDS follow the statutory rules.
    onSave({
      annualCTC,
      hra: amount('hra'),
      transportAllowance: amount('transportAllowance'),
      medicalAllowance: amount('medicalAllowance'),
      specialAllowance: amount('specialAllowance'),
      dearnessAllowance,
      healthInsuranceMonthly: amount('healthInsuranceMonthly'),
      effectiveDate,
      ...(reason ? { reason } : {}),
    });
  };

  const moneyInput = (field: MoneyField, label: string, extra: Partial<React.ComponentProps<typeof Input>> = {}) => (
    <Input
      label={label}
      type="number"
      inputMode="decimal"
      min={0}
      step="0.01"
      value={values[field]}
      onChange={(e) => setValues((v) => ({ ...v, [field]: e.target.value }))}
      error={show(field)}
      {...extra}
    />
  );

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={structure ? 'Revise Salary Structure' : 'Add Salary Structure'}
      description={`CTC and monthly earnings for ${person.employeeName} (${person.employeeCode})`}
      maxWidth="xl"
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-5 py-2">
        <div className="p-3.5 border rounded-xl bg-muted/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div>
            <p className="font-black text-sm text-foreground">{person.employeeName}</p>
            <p className="text-muted-foreground">{[person.designation, person.departmentName].filter(Boolean).join(' • ') || '—'}</p>
          </div>
          <div className="sm:text-right">
            <span className="text-[10px] uppercase font-bold text-muted-foreground">Current Annual CTC</span>
            <p className="font-mono text-base font-extrabold text-foreground">{structure ? formatCurrency(structure.annualCTC) : 'No structure yet'}</p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-primary border-b pb-1">
              1. CTC & Monthly Earnings
            </h4>
            {moneyInput('annualCTC', 'Annual CTC (₹)', { required: true, min: 1 })}

            <div className="rounded-xl border bg-muted/30 p-2.5">
              <p className="text-xs font-semibold text-foreground">Monthly Basic Salary</p>
              {policyFailed ? (
                <div className="mt-1 space-y-1">
                  <p className="text-[11px] text-destructive">
                    The basic-salary policy could not be loaded — this is not a statement that none is set.
                  </p>
                  <button
                    type="button"
                    onClick={() => { void refetchPolicy(); }}
                    className="text-[11px] font-bold text-primary underline underline-offset-2"
                  >
                    Retry
                  </button>
                </div>
              ) : !policy ? (
                <p className="text-[11px] text-muted-foreground mt-1">Loading the configured policy…</p>
              ) : derivedMonthlyBasic == null ? (
                <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-1">
                  Not configured. Basic salary is a percentage of CTC set in
                  Settings &gt; Payroll Rules, and the server refuses to save a
                  structure until it is set. Nothing is assumed in its place.
                </p>
              ) : (
                <>
                  <p className="font-mono text-base font-extrabold text-foreground">
                    {formatCurrency(derivedMonthlyBasic)}
                  </p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    {basicPercent}% of CTC, per the configured policy. Provident fund,
                    ESI and gratuity are calculated on this figure.
                  </p>
                </>
              )}
            </div>

            {moneyInput('hra', 'House Rent Allowance (HRA) (₹)')}
            {moneyInput('transportAllowance', 'Transport Allowance (₹)')}
            {moneyInput('medicalAllowance', 'Medical Allowance (₹)')}
            {moneyInput('specialAllowance', 'Special Allowance (₹)')}

            <Input
              label="Dearness Allowance (DA) (₹)"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={dearnessAllowanceText}
              placeholder="Not recorded"
              onChange={(e) => setDearnessAllowanceText(e.target.value)}
              error={show('dearnessAllowance')}
              helperText="Leave blank if DA is not recorded; enter 0 if none is paid. A Basic + DA basis (gratuity, leave encashment, notice recovery) is blocked while it is blank."
            />
          </div>

          <div className="space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400 border-b pb-1">
              2. Deductions & Revision
            </h4>

            {moneyInput('healthInsuranceMonthly', 'Health Insurance Premium (₹ / month)')}

            <p className="text-[10px] text-muted-foreground rounded-lg border bg-muted/20 p-2.5">
              Income tax (TDS), provident fund, ESI and professional tax are computed by the payroll
              engine from the statutory rules when the cycle runs; they are not set here.
            </p>

            <Input
              label="Effective From"
              type="date"
              value={effectiveDate}
              onChange={(e) => setEffectiveDate(e.target.value)}
              error={show('effectiveDate')}
            />

            {structure && (
              <Select
                label={ctcChanged ? 'Reason for the CTC change (required)' : 'Reason for the CTC change'}
                value={reason}
                onChange={(e) => setReason(e.target.value as SalaryRevisionReason | '')}
                placeholder="Choose a reason"
                options={SALARY_REVISION_REASONS.map((r) => ({ value: r, label: r }))}
                error={show('reason')}
              />
            )}
          </div>
        </div>

        <div className="p-4 border rounded-xl bg-card grid grid-cols-2 gap-2 text-center text-xs">
          <div className="border-r pr-2">
            <span className="text-[10px] uppercase font-bold text-muted-foreground">Monthly Gross</span>
            <p className="font-mono font-bold text-foreground text-sm mt-0.5">
              {derivedMonthlyBasic == null ? '—' : formatCurrency(calculatedMonthlyGross)}
            </p>
          </div>
          <div className="pl-2">
            <span className="text-[10px] uppercase font-bold text-muted-foreground">CTC per Month</span>
            <p className="font-mono font-bold text-foreground text-sm mt-0.5">{annualCTC > 0 ? formatCurrency(Math.round(monthlyCtc * 100) / 100) : '—'}</p>
          </div>
        </div>
        {exceedsCtc && (
          <p role="status" className="text-[11px] text-amber-700 dark:text-amber-300 text-center">
            The monthly earnings add up to more than the CTC per month. Check the allowances before saving.
          </p>
        )}

        <div className="flex justify-end gap-3 pt-2 border-t">
          <Button variant="outline" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" isLoading={isSaving} className="gap-1">
            <Check className="h-4 w-4" /> Save Salary Structure
          </Button>
        </div>
      </form>
    </Dialog>
  );
};
