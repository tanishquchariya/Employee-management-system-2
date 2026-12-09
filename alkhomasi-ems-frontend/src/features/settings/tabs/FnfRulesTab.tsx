import React, { useState } from 'react';
import { Save, UserMinus } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import { FnfRules } from '../../../types/settings';
import { useToast } from '../../../context/ToastContext';

interface FnfRulesTabProps {
  data: FnfRules;
  onSave: (data: FnfRules) => Promise<void>;
}

const BASIS = [
  { value: 'BASIC', label: 'Basic' },
  { value: 'BASIC_DA', label: 'Basic + DA (blocked for anyone whose structure has no DA recorded)' },
  { value: 'GROSS', label: 'Monthly gross (basic + allowances)' },
];
const DIVISOR = [
  { value: '26', label: '26 days' },
  { value: '30', label: '30 days' },
  { value: 'CALENDAR_DAYS', label: 'Calendar days in the exit month' },
  { value: 'WORKING_DAYS', label: 'Working days in the exit month' },
];

/** Organisation Full & Final policy. Unset fields stay unset; F&F submit refuses until they are set. */
export const FnfRulesTab: React.FC<FnfRulesTabProps> = ({ data, onSave }) => {
  const { addToast } = useToast();
  const [form, setForm] = useState<FnfRules>(data);
  const [isSaving, setIsSaving] = useState(false);
  const set = <K extends keyof FnfRules>(key: K, value: FnfRules[K]) => setForm((f) => ({ ...f, [key]: value }));
  const numberOrNull = (v: string) => (v.trim() === '' ? null : Number(v));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsSaving(true);
      await onSave(form);
      addToast({ title: 'Full & Final rules saved', message: 'Draft settlements pick these up on their next recompute.', type: 'success' });
    } catch (err: unknown) {
      addToast({ title: 'Error', message: (err as Error)?.message || 'Failed to save the Full & Final rules.', type: 'error' });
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
              <UserMinus className="h-4 w-4 text-primary" /> Full &amp; Final Settlement Rules
            </CardTitle>
            <CardDescription>
              Notice recovery, leave encashment and due date. Statutory figures (gratuity ceiling, tax exemption caps) are signed off by finance in the server configuration, not here.
            </CardDescription>
          </div>
          <Button type="submit" size="sm" disabled={isSaving} className="font-bold rounded-xl gap-1.5 cursor-pointer shrink-0 whitespace-nowrap">
            <Save className="h-4 w-4" /> {isSaving ? 'Saving...' : 'Save Rules'}
          </Button>
        </CardHeader>
        <CardContent className="space-y-6 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <Input label="Default notice period (days)" type="number" min={0} max={365}
              value={form.noticePeriodDefaultDays ?? ''} placeholder="Not set"
              onChange={(e) => set('noticePeriodDefaultDays', numberOrNull(e.target.value))}
              helperText="Used when the employee record has no notice period." />
            <Select label="Notice days served are counted as" value={form.noticeServedDayCount} placeholder="Not set"
              options={[{ value: 'CALENDAR_INCLUSIVE', label: 'Calendar days, both ends inclusive' }, { value: 'CALENDAR_EXCLUSIVE', label: 'Calendar days, resignation day excluded' }]}
              onChange={(e) => set('noticeServedDayCount', e.target.value as FnfRules['noticeServedDayCount'])} />
            <Input label="F&F due (working days after last day)" type="number" min={0} max={60}
              value={form.dueDateWorkingDays ?? ''} placeholder="Not set"
              onChange={(e) => set('dueDateWorkingDays', numberOrNull(e.target.value))} />
            <Select label="Notice recovery basis" value={form.noticeRecoveryBasis} placeholder="Not set" options={BASIS}
              onChange={(e) => set('noticeRecoveryBasis', e.target.value as FnfRules['noticeRecoveryBasis'])} />
            <Select label="Notice recovery divisor" value={form.noticeRecoveryDivisor} placeholder="Not set" options={DIVISOR}
              onChange={(e) => set('noticeRecoveryDivisor', e.target.value as FnfRules['noticeRecoveryDivisor'])} />
            <div />
            <Select label="Leave encashment basis" value={form.leaveEncashmentBasis} placeholder="Not set" options={BASIS}
              onChange={(e) => set('leaveEncashmentBasis', e.target.value as FnfRules['leaveEncashmentBasis'])} />
            <Select label="Leave encashment divisor" value={form.leaveEncashmentDivisor} placeholder="Not set" options={DIVISOR}
              onChange={(e) => set('leaveEncashmentDivisor', e.target.value as FnfRules['leaveEncashmentDivisor'])} />
          </div>
          <fieldset className="space-y-2">
            <legend className="text-xs font-semibold uppercase tracking-wider">Recover a notice shortfall when the reason is</legend>
            {([['noticeRecoveryResigned', 'Resigned'], ['noticeRecoveryTerminated', 'Terminated'], ['noticeRecoveryAbsconded', 'Absconded']] as const).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2">
                <input type="checkbox" checked={form[key]} onChange={(e) => set(key, e.target.checked)} /> {label}
              </label>
            ))}
            <p className="text-muted-foreground">Never recovered on retirement. HR can waive any individual recovery with a recorded reason.</p>
          </fieldset>
        </CardContent>
      </Card>
    </form>
  );
};
