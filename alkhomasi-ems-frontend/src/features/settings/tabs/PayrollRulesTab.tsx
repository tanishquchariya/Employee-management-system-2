import React, { useState } from 'react';
import { CreditCard, Save, Percent, Plus, Trash2, Layers, Calculator } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { PayrollRules, TaxSlabRule } from '../../../types/settings';
import { useToast } from '../../../context/ToastContext';
import { errorMessage } from '../../../lib/errorHandler';

interface PayrollRulesTabProps {
  data: PayrollRules;
  onSave: (data: PayrollRules) => Promise<void>;
}

export const PayrollRulesTab: React.FC<PayrollRulesTabProps> = ({ data, onSave }) => {
  const { addToast } = useToast();
  const [form, setForm] = useState<PayrollRules>({
    ...data,
    /*
     * `|| 22` removed. 22 is the BACKEND's default for this field
     * (settings.defaults.js), and repeating it here made the form a second
     * source for it: a served value the client failed to read, or a server
     * that started returning a different figure, would both have been
     * papered over with 22 and then saved back as if it were configured.
     */
    standardWorkDaysPerMonth: data.standardWorkDaysPerMonth,
    pfContributionBasis: data.pfContributionBasis ?? '',
    overtimeRateMultiplier: data.overtimeRateMultiplier,
    lopCalculationBasis: data.lopCalculationBasis || 'WorkingDays',
    allowLossOfPayDeductions: data.allowLossOfPayDeductions ?? true,
    /*
     * The five placeholder tiers that used to sit here — Tier 1 (Tax-Free)
     * 0–1500 through Tier 5 (Executive) 15000+ — were a COPY of the
     * backend's own placeholder slabs, which its defaults file marks "NOT
     * UPDATED FOR INDIAN PAYROLL" and gates on the MONEY-1/MONEY-2
     * decisions. Copied into the client they stopped being a placeholder
     * and became a table an administrator could see, edit and save as the
     * organisation's withholding tiers.
     *
     * They also do not produce the tax on anyone's payslip: TDS is computed
     * from the dated statutory config (INCOME_TAX_NEW_REGIME), which is why
     * the payroll analytics banding stopped reading these slabs. A table
     * that looks like it sets withholding and does not is the
     * `providentFundRate: 6` defect again.
     *
     * The served value, whatever it is, and an empty state when there is
     * none.
     */
    taxSlabs: data.taxSlabs || [],
  });
  const [isSaving, setIsSaving] = useState(false);

  const handleAddSlab = () => {
    const lastSlab = form.taxSlabs?.[form.taxSlabs.length - 1];
    const minInc = lastSlab?.maxIncome ? lastSlab.maxIncome + 1 : 15001;
    const newSlab: TaxSlabRule = {
      id: `ts-${Date.now()}`,
      tierName: `Tier ${(form.taxSlabs?.length || 0) + 1}`,
      minIncome: minInc,
      maxIncome: null,
      taxRatePercent: 25,
    };
    setForm((p) => ({
      ...p,
      taxSlabs: [...(p.taxSlabs || []), newSlab],
    }));
  };

  const handleUpdateSlab = <K extends keyof TaxSlabRule>(id: string, field: K, value: TaxSlabRule[K]) => {
    setForm((p) => ({
      ...p,
      taxSlabs: (p.taxSlabs || []).map((s) => (s.id === id ? { ...s, [field]: value } : s)),
    }));
  };

  const handleDeleteSlab = (id: string) => {
    setForm((p) => ({
      ...p,
      taxSlabs: (p.taxSlabs || []).filter((s) => s.id !== id),
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (form.payFrequency !== 'Monthly') {
      addToast({ title: 'Payroll rules not saved', message: 'Payroll runs monthly only. Choose Monthly as the payroll frequency.', type: 'error' });
      return;
    }
    try {
      setIsSaving(true);
      await onSave(form);
      addToast({
        title: 'Payroll Rules Saved',
        message: 'Disbursement frequency, progressive tax slabs, statutory rates, and LOP calculation rules saved.',
        type: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Error',
        message: errorMessage(err, 'Failed to save payroll rules.'),
        type: 'error',
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <Card className="border-border shadow-xs">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <CardTitle className="text-base font-extrabold flex items-center gap-2">
              <CreditCard className="h-4 w-4 text-primary" />
              Payroll Disbursement & Calculation Engine Configuration
            </CardTitle>
            <CardDescription>
              Configure payment cycles, progressive tax slabs, attendance/leave LOP rules, and statutory withholdings
            </CardDescription>
          </div>

          <Button type="submit" size="sm" disabled={isSaving} className="font-bold rounded-xl gap-1.5 cursor-pointer">
            <Save className="h-4 w-4" /> {isSaving ? 'Saving...' : 'Save Rules'}
          </Button>
        </CardHeader>

        <CardContent className="space-y-6 text-xs">
          {/* Payment Cycle & Work Days */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="space-y-1.5">
              <label className="font-bold text-foreground block">Payroll Frequency *</label>
              <select
                value={form.payFrequency}
                onChange={(e) => setForm((p) => ({ ...p, payFrequency: e.target.value as PayrollRules['payFrequency'] }))}
                className="w-full h-9 bg-background border border-input rounded-xl px-3 font-semibold focus:outline-none focus:ring-1 focus:ring-primary"
              >
                <option value="Monthly">Monthly</option>
                {/* Payroll runs monthly only; a stored legacy value stays visible so it can be changed. */}
                {form.payFrequency && form.payFrequency !== 'Monthly' && (
                  <option value={form.payFrequency} disabled>{form.payFrequency} (not supported)</option>
                )}
              </select>
              {form.payFrequency !== 'Monthly' && (
                <p role="alert" className="text-destructive font-semibold">
                  Payroll runs monthly only. Choose Monthly before saving.
                </p>
              )}
            </div>

            <Input
              label="Default Monthly Pay Day (e.g. 28th)"
              type="number"
              min={1}
              max={31}
              value={form.payDayOfMonth}
              onChange={(e) => setForm((p) => ({ ...p, payDayOfMonth: Number(e.target.value) }))}
            />

            <Input
              label="Standard Work Days / Month"
              type="number"
              min={15}
              max={31}
              value={form.standardWorkDaysPerMonth || 22}
              onChange={(e) => setForm((p) => ({ ...p, standardWorkDaysPerMonth: Number(e.target.value) }))}
            />

            <Input
              label="Display Currency Symbol"
              value={form.currencySymbol}
              onChange={(e) => setForm((p) => ({ ...p, currencySymbol: e.target.value }))}
            />
          </div>

          {/* Attendance & Leave Integration (LOP & Overtime) */}
          <div className="space-y-3 pt-4 border-t border-border">
            <h3 className="font-bold text-foreground uppercase tracking-wider text-[11px] flex items-center gap-1.5">
              <Calculator className="h-3.5 w-3.5 text-primary" /> Attendance & Leave Deductions (LOP & Overtime)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <label className="font-bold text-foreground block">Loss of Pay (LOP) Basis</label>
                <select
                  value={form.lopCalculationBasis}
                  onChange={(e) => setForm((p) => ({ ...p, lopCalculationBasis: e.target.value as PayrollRules['lopCalculationBasis'] }))}
                  className="w-full h-9 bg-background border border-input rounded-xl px-3 font-semibold focus:outline-none focus:ring-1 focus:ring-primary"
                >
                  <option value="WorkingDays">Working Days (Base Salary / Work Days)</option>
                  <option value="CalendarDays">Calendar Days (Base Salary / 30 Days)</option>
                </select>
              </div>

              <Input
                label="Overtime Rate Multiplier (e.g. 1.5x)"
                type="number"
                step="0.1"
                min={1}
                max={3}
                value={form.overtimeRateMultiplier}
                onChange={(e) => setForm((p) => ({ ...p, overtimeRateMultiplier: Number(e.target.value) }))}
              />

              <div className="flex items-center justify-between p-3.5 rounded-2xl border bg-muted/20">
                <div>
                  <p className="font-bold text-foreground">Enable Loss of Pay (LOP) Deductions</p>
                  <p className="text-[11px] text-muted-foreground">Auto-deduct salary for unpaid leave & unexcused absences</p>
                </div>
                <input
                  type="checkbox"
                  checked={form.allowLossOfPayDeductions}
                  onChange={(e) => setForm((p) => ({ ...p, allowLossOfPayDeductions: e.target.checked }))}
                  className="rounded border-input text-primary focus:ring-primary h-4 w-4 cursor-pointer"
                />
              </div>
            </div>
          </div>

          {/* Progressive Tax Slabs */}
          <div className="space-y-3 pt-4 border-t border-border">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-bold text-foreground uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                  <Layers className="h-3.5 w-3.5 text-primary" /> Progressive Tax Slabs (Monthly Income Brackets)
                </h3>
                {/*
                  * This read "The central engine evaluates monthly taxable
                  * gross against these progressive tiers". It does not:
                  * income tax is computed from the dated statutory config
                  * (INCOME_TAX_NEW_REGIME), and payroll analytics stopped
                  * reading these slabs for the same reason. Saying so is the
                  * difference between a table that is not used yet and a
                  * table an administrator believes sets withholding.
                  */}
                <p className="text-[11px] text-muted-foreground">
                  Company withholding tiers. Income tax on payslips is computed from the
                  statutory slabs for the financial year, not from this table.
                </p>
              </div>
              <Button type="button" size="sm" variant="outline" onClick={handleAddSlab} className="gap-1 rounded-lg">
                <Plus className="h-3.5 w-3.5" /> Add Tax Tier
              </Button>
            </div>

            <div className="space-y-2">
              {(form.taxSlabs || []).length === 0 && (
                <p className="text-[11px] text-muted-foreground border border-dashed border-border rounded-xl p-3">
                  No withholding tiers are configured. Nothing is assumed in their place —
                  add a tier to define one.
                </p>
              )}
              {(form.taxSlabs || []).map((slab) => (
                <div key={slab.id} className="grid grid-cols-12 gap-2 items-center bg-muted/30 p-2.5 rounded-xl border border-border">
                  <div className="col-span-3">
                    <input
                      type="text"
                      placeholder="Tier Name"
                      value={slab.tierName}
                      onChange={(e) => handleUpdateSlab(slab.id, 'tierName', e.target.value)}
                      className="w-full h-8 bg-background border border-input rounded-lg px-2 text-xs font-semibold"
                    />
                  </div>
                  <div className="col-span-3 flex items-center gap-1">
                    <span className="text-[10px] text-muted-foreground font-mono">{form.currencySymbol}</span>
                    <input
                      type="number"
                      placeholder="Min Income"
                      value={slab.minIncome}
                      onChange={(e) => handleUpdateSlab(slab.id, 'minIncome', Number(e.target.value))}
                      className="w-full h-8 bg-background border border-input rounded-lg px-2 text-xs font-semibold"
                    />
                  </div>
                  <div className="col-span-3 flex items-center gap-1">
                    <span className="text-[10px] text-muted-foreground font-mono">to {form.currencySymbol}</span>
                    <input
                      type="number"
                      placeholder="Max (blank for ∞)"
                      value={slab.maxIncome === null ? '' : slab.maxIncome}
                      onChange={(e) =>
                        handleUpdateSlab(slab.id, 'maxIncome', e.target.value === '' ? null : Number(e.target.value))
                      }
                      className="w-full h-8 bg-background border border-input rounded-lg px-2 text-xs font-semibold"
                    />
                  </div>
                  <div className="col-span-2 flex items-center gap-1">
                    <input
                      type="number"
                      step="0.1"
                      placeholder="Rate %"
                      value={slab.taxRatePercent}
                      onChange={(e) => handleUpdateSlab(slab.id, 'taxRatePercent', Number(e.target.value))}
                      className="w-full h-8 bg-background border border-input rounded-lg px-2 text-xs font-semibold"
                    />
                    <span className="text-[11px] font-bold text-muted-foreground">%</span>
                  </div>
                  <div className="col-span-1 flex justify-end">
                    <button aria-label="Remove Slab"
                      type="button"
                      onClick={() => handleDeleteSlab(slab.id)}
                      className="p-1 text-muted-foreground hover:text-rose-500 rounded-md transition-colors"
                      title="Remove Slab"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Statutory Taxes & Withholding */}
          <div className="space-y-3 pt-4 border-t border-border">
            <h3 className="font-bold text-foreground uppercase tracking-wider text-[11px] flex items-center gap-1.5">
              <Percent className="h-3.5 w-3.5 text-primary" /> Statutory Deductions & Fixed Rates (%)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/*
                 "Fallback Flat Tax Withholding", "Annual Bonus Cycle Month" and
                 "Auto-Generate PDF Pay Slips" are not offered: nothing reads
                 them (TDS is from the statutory slabs, bonuses are adjustments,
                 and there is no payslip publishing). The stored values are kept.
               */}
              {/*
                 "Provident Fund Tax Rate" and "ESI Tax Rate" have been removed.
                 They were bound to `providentFundEmployeeRate` and
                 `esiEmployeeRate` — the US Social Security and Medicare rates
                 under Indian names — and the settings endpoint does not accept
                 either field, so editing them changed nothing on the server
                 while appearing to save.
               */}
              {/*
                 The PF rate input is gone: 12% and the ₹15,000 ceiling are
                 statute, not settings. What is configurable is whether to
                 contribute above the ceiling, which EPF Scheme 2026 makes
                 voluntary. "Not set" is a real state and payroll refuses while
                 it holds — deliberately, because either default would put a
                 wrong-but-plausible deduction on a payslip.
               */}
              <div className="space-y-1.5">
                <label className="font-bold text-foreground block">
                  Provident Fund — contribution basis
                </label>
                <select
                  value={form.pfContributionBasis ?? ''}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, pfContributionBasis: e.target.value as PayrollRules['pfContributionBasis'] }))
                  }
                  className="w-full h-9 bg-background border border-input rounded-xl px-3 font-semibold focus:outline-none focus:ring-1 focus:ring-primary"
                >
                  <option value="">Not set — payroll will refuse</option>
                  <option value="CEILING">On wages up to ₹15,000 (statutory minimum)</option>
                  <option value="FULL_BASIC">On full basic salary (voluntary, above ceiling)</option>
                </select>
                <p className="text-[10px] text-muted-foreground">
                  Rate (12%) and the ceiling are statutory and not editable here.
                </p>
              </div>

              {/*
                Basic as a percentage of CTC. Same shape as the field above and
                for the same reason: basic is the wage base for PF, ESI and
                gratuity, so an unset value refuses rather than defaulting.

                It replaced `Math.round((annualCTC / 12) * 0.5)` in
                SalaryStructureModal, which submitted a basic salary the server
                stored verbatim — one split per person, decided by a literal in
                a form, with nothing to check it against.
              */}
              <div className="space-y-1.5">
                <label className="font-bold text-foreground block">
                  Basic salary — percentage of CTC
                </label>
                <input
                  type="number"
                  min={50}
                  max={100}
                  step="0.5"
                  value={form.basicPercentOfCTC ?? ''}
                  placeholder="Not set — salary structures will refuse"
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      basicPercentOfCTC: e.target.value === '' ? null : Number(e.target.value),
                    }))
                  }
                  className="w-full h-9 bg-background border border-input rounded-xl px-3 font-semibold focus:outline-none focus:ring-1 focus:ring-primary"
                />
                <p className="text-[10px] text-muted-foreground">
                  Provident fund, ESI and gratuity are all calculated on basic. Minimum 50% —
                  basic + DA + retaining allowance cannot be less than half of total
                  remuneration.
                </p>
              </div>
            </div>
          </div>

        </CardContent>
      </Card>
    </form>
  );
};

