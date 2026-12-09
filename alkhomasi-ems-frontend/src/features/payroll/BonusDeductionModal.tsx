import React, { useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import { BonusDeductionRecord } from '../../types/payroll';
import type { EmployeeOption } from '../shared/useEmployeeOptions';
import { Dialog } from '../../components/ui/Dialog';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { formatPayrollCycleLabel, currentPayrollCycleKey, shiftCycleKey } from '../../config/locale';

interface BonusDeductionModalProps {
  isOpen: boolean;
  onClose: () => void;
  employees: EmployeeOption[];
  onAdd: (record: Omit<BonusDeductionRecord, 'id' | 'createdAt' | 'status'>) => void;
  isSubmitting?: boolean;
}

export const BonusDeductionModal: React.FC<BonusDeductionModalProps> = ({
  isOpen,
  onClose,
  employees,
  onAdd,
  isSubmitting = false,
}) => {
  /*
   * Defaulted to the first employee in the list, so a bonus or a deduction
   * submitted without touching the select was filed against whoever that
   * happened to be. Empty, with an explicit prompt in the option list.
   */
  const [employeeId, setEmployeeId] = useState<string>('');
  const [type, setType] = useState<'Bonus' | 'Deduction'>('Bonus');
  const [category, setCategory] = useState<BonusDeductionRecord['category']>('Performance Bonus');
  // Was pre-filled with 500, which files a real adjustment nobody typed.
  const [amount, setAmount] = useState<number | ''>('');
  /*
   * The adjustment endpoint validates `payrollCycle` as ^\d{4}-\d{2}$, so this
   * holds the cycle KEY. It used to hold the label 'August 2026' — a fixed past
   * month in a format the server rejects.
   */
  const [payrollCycle, setPayrollCycle] = useState<string>(() => currentPayrollCycleKey());
  const [reason, setReason] = useState<string>('');

  // Next month, the current one (IST) and the three before, as keys.
  const cycleOptions = useMemo(() => {
    const thisCycle = currentPayrollCycleKey();
    return Array.from({ length: 5 }, (_, i) => {
      const key = shiftCycleKey(thisCycle, 1 - i);
      return { value: key, label: formatPayrollCycleLabel(key) };
    });
  }, []);

  const bonusCategories: BonusDeductionRecord['category'][] = ['Performance Bonus', 'Spot Award', 'Holiday Allowance', 'Commission'];
  const deductionCategories: BonusDeductionRecord['category'][] = ['Unpaid Leave Penalty', 'Loan Repayment', 'Equipment Adjustment'];

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const emp = employees.find((e) => e.id === employeeId);
    if (!emp) return;

    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) return;

    onAdd({
      employeeId: emp.id,
      employeeName: emp.name,
      type,
      category,
      amount: numericAmount,
      payrollCycle,
      // Required by the form; never filled in on the user's behalf.
      reason: reason.trim(),
      // No status: the server creates it Pending, for a second person to approve.
    });
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title="Add Bonus or Deduction Entry"
      description="Record discretionary incentive compensation or custom payroll withholdings. Entries are saved as Pending until another payroll manager approves them."
      maxWidth="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4 py-2">
        <div>
          <label htmlFor="adj-employee" className="text-xs font-semibold text-foreground mb-1 block">Employee</label>
          <Select
            id="adj-employee"
            value={employeeId}
            onChange={(e) => setEmployeeId(e.target.value)}
            required
            options={[
              { value: '', label: 'Employee — select one…' },
              ...employees.map((e) => ({
                value: e.id,
                label: `${e.name} (${[e.employeeCode, e.department?.name].filter(Boolean).join(' - ')})`,
              })),
            ]}
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-semibold text-foreground mb-1 block">Entry Type</label>
            <div className="flex rounded-lg border p-1 bg-muted/30">
              <button
                type="button"
                className={`flex-1 py-1.5 text-xs font-bold rounded-md transition-all ${
                  type === 'Bonus'
                    ? 'bg-emerald-600 text-white shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
                onClick={() => {
                  setType('Bonus');
                  setCategory(bonusCategories[0]);
                }}
              >
                + Bonus
              </button>
              <button
                type="button"
                className={`flex-1 py-1.5 text-xs font-bold rounded-md transition-all ${
                  type === 'Deduction'
                    ? 'bg-rose-600 text-white shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
                onClick={() => {
                  setType('Deduction');
                  setCategory(deductionCategories[0]);
                }}
              >
                - Deduction
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="adj-payroll-cycle" className="text-xs font-semibold text-foreground mb-1 block">Payroll Cycle</label>
            <Select
              id="adj-payroll-cycle"
              value={payrollCycle}
              onChange={(e) => setPayrollCycle(e.target.value)}
              options={cycleOptions}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="adj-category" className="text-xs font-semibold text-foreground mb-1 block">Category</label>
            <Select
              id="adj-category"
              value={category}
              onChange={(e) => setCategory(e.target.value as BonusDeductionRecord['category'])}
              options={(type === 'Bonus' ? bonusCategories : deductionCategories).map((cat) => ({
                value: cat,
                label: cat,
              }))}
            />
          </div>

          <div>
            <label htmlFor="adj-amount" className="text-xs font-semibold text-foreground mb-1 block">Amount (₹)</label>
            <Input
              id="adj-amount"
              type="number"
              value={amount}
              onChange={(e) => setAmount(e.target.value === '' ? '' : Number(e.target.value))}
              required
              min={1}
              max={10000000}
              step="0.01"
            />
          </div>
        </div>

        <div>
          <label htmlFor="adj-description-justification" className="text-xs font-semibold text-foreground mb-1 block">Description / Justification</label>
          <Input
            id="adj-description-justification"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Q2 Outstanding Performance Award"
            required
            maxLength={500}
          />
        </div>

        <div className="flex justify-end gap-3 pt-3 border-t">
          <Button variant="outline" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" isLoading={isSubmitting} className="gap-1">
            <Check className="h-4 w-4" /> Save Record
          </Button>
        </div>
      </form>
    </Dialog>
  );
};
