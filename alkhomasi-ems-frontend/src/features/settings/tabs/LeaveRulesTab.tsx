import React, { useState } from 'react';
import { Calendar, Plus, Trash2, Edit2, Save } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Badge } from '../../../components/ui/Badge';
import { Dialog } from '../../../components/ui/Dialog';
import { LeaveRules, LeaveTypeRule } from '../../../types/settings';
import { useToast } from '../../../context/ToastContext';
import { EnterpriseDataTable, ColumnDef } from '../../../components/ui/EnterpriseDataTable';
import { leaveRulesSchema } from '../../../validation/settings.validator';
import { errorMessage } from '../../../lib/errorHandler';

interface LeaveRulesTabProps {
  data: LeaveRules;
  onSave: (data: LeaveRules) => Promise<void>;
}

export const LeaveRulesTab: React.FC<LeaveRulesTabProps> = ({ data, onSave }) => {
  const { addToast } = useToast();
  const [rules, setRules] = useState<LeaveRules>(data);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Modal Form state
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  // Text while editing, so a new category starts blank rather than with quotas nobody chose.
  const [annualQuotaDays, setAnnualQuotaDays] = useState('');
  const [carryForwardLimitDays, setCarryForwardLimitDays] = useState('');
  const [advanceNoticeDays, setAdvanceNoticeDays] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isPaid, setIsPaid] = useState(true);
  const [allowEncashment, setAllowEncashment] = useState(false);
  const [requireMedicalCertificate, setRequireMedicalCertificate] = useState(false);
  // Blank = carry-forward not set up (none is applied).
  const [carryFromYear, setCarryFromYear] = useState(data.carryForwardFromYear == null ? '' : String(data.carryForwardFromYear));
  const [carryFromYearError, setCarryFromYearError] = useState('');

  const openAddModal = () => {
    setEditingId(null);
    setName('');
    setCode('');
    setAnnualQuotaDays('');
    setCarryForwardLimitDays('');
    setAdvanceNoticeDays('');
    setFieldErrors({});
    setIsPaid(true);
    setAllowEncashment(false);
    setRequireMedicalCertificate(false);
    setIsModalOpen(true);
  };

  const openEditModal = (rule: LeaveTypeRule) => {
    setEditingId(rule.id);
    setName(rule.name);
    setCode(rule.code);
    setAnnualQuotaDays(String(rule.annualQuotaDays));
    setCarryForwardLimitDays(String(rule.carryForwardLimitDays));
    setAdvanceNoticeDays(String(rule.advanceNoticeDays));
    setFieldErrors({});
    setIsPaid(rule.isPaid);
    setAllowEncashment(rule.allowEncashment);
    setRequireMedicalCertificate(rule.requireMedicalCertificate);
    setIsModalOpen(true);
  };

  const handleModalSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const errors: Record<string, string> = {};
    if (!name.trim()) errors.name = 'Name the leave category.';
    if (!code.trim()) errors.code = 'Give it a short code.';
    else if (rules.leaveTypes.some((lt) => lt.id !== editingId && lt.code.toUpperCase() === code.trim().toUpperCase())) {
      errors.code = 'Another category already uses this code.';
    }
    const days = (value: string, integer: boolean) => {
      const n = Number(value);
      return value.trim() !== '' && Number.isFinite(n) && n >= 0 && n <= 365 && (!integer || Number.isInteger(n));
    };
    if (!days(annualQuotaDays, false)) errors.annualQuotaDays = 'Days from 0 to 365.';
    if (!days(carryForwardLimitDays, false)) errors.carryForwardLimitDays = 'Days from 0 to 365.';
    if (!days(advanceNoticeDays, true)) errors.advanceNoticeDays = 'Whole days from 0 to 365.';
    setFieldErrors(errors);
    if (Object.keys(errors).length) return;
    const quota = Number(annualQuotaDays);
    const rollover = Number(carryForwardLimitDays);
    const notice = Number(advanceNoticeDays);

    if (editingId) {
      setRules((prev) => ({
        ...prev,
        leaveTypes: prev.leaveTypes.map((lt) =>
          lt.id === editingId
            ? {
                ...lt,
                name: name.trim(),
                code: code.trim().toUpperCase(),
                annualQuotaDays: quota,
                carryForwardLimitDays: rollover,
                advanceNoticeDays: notice,
                isPaid,
                allowEncashment,
                requireMedicalCertificate,
              }
            : lt
        ),
      }));
      /* "Rule Updated" overstated it: this edits the form, and nothing is
       * persisted until the tab's own Save. The wording now says which of the
       * two has happened. */
      addToast({ title: 'Rule edited', message: `"${name}" changed. Save to apply.`, type: 'info' });
    } else {
      const newRule: LeaveTypeRule = {
        id: `lt-${Date.now()}`,
        name: name.trim(),
        code: code.trim().toUpperCase(),
        annualQuotaDays: quota,
        carryForwardLimitDays: rollover,
        advanceNoticeDays: notice,
        isPaid,
        allowEncashment,
        requireMedicalCertificate,
        color: 'bg-primary',
      };
      setRules((prev) => ({
        ...prev,
        leaveTypes: [...prev.leaveTypes, newRule],
      }));
      addToast({ title: 'Leave Category Added', message: `Added "${name}" leave type.`, type: 'success' });
    }
    setIsModalOpen(false);
  };

  const handleDelete = (id: string, ruleName: string) => {
    if (confirm(`Are you sure you want to delete "${ruleName}" leave category?`)) {
      setRules((prev) => ({
        ...prev,
        leaveTypes: prev.leaveTypes.filter((lt) => lt.id !== id),
      }));
      /*
       * The wording, not the mechanism. This removes the row from local state;
       * nothing reaches the server until Save Leave Policy is pressed. It said
       * "Leave Category Removed — Deleted {name}." which is a claim about the
       * stored policy, and a user who closed the tab at that point would have
       * changed nothing at all.
       */
      addToast({
        title: 'Leave category staged for removal',
        message: `"${ruleName}" will be removed when you save the leave policy.`,
        type: 'info',
      });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const fromText = carryFromYear.trim();
    const fromYear = fromText === '' ? null : Number(fromText);
    const checked = leaveRulesSchema.shape.carryForwardFromYear.safeParse(fromYear);
    if (!checked.success) {
      setCarryFromYearError(checked.error.issues[0]?.message ?? 'Enter a year such as 2026, or leave it blank.');
      return;
    }
    setCarryFromYearError('');
    try {
      setIsSaving(true);
      // Leave years are calendar years: always January, whatever an older document held.
      const policy: LeaveRules = Object.assign({}, rules, { fiscalYearStart: 'January', carryForwardFromYear: checked.data });
      await onSave(policy);
      addToast({
        title: 'Leave Policy Saved',
        message: 'Leave quota rules and eligibility constraints saved.',
        type: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Error',
        message: errorMessage(err, 'Failed to save leave rules.'),
        type: 'error',
      });
    } finally {
      setIsSaving(false);
    }
  };

  /*
   * The row type is STATED, not inferred.
   *
   * `EnterpriseDataTableProps<T>` declares `accessorKey?: keyof T | string`, so
   * when `columns` is an inline literal TypeScript infers T from the accessor
   * keys as an intersection of `{ <key>: any }` — and every field a `cell`
   * renderer reads but no column declares then reads as missing. Thirty-one of
   * the offline typecheck's errors were that, across six files.
   *
   * `(typeof rules.leaveTypes)[number]` pins T to the row the table is actually given, which
   * is the whole point: the compiler now checks that each cell renderer reads a
   * field the row has. Same annotation as ReportAuditLogTab and
   * TraineeBatchesPage; no change to the component.
   */
  type TableRow = (typeof rules.leaveTypes)[number];
  const tableColumns: ColumnDef<TableRow>[] = [
              {
                id: 'name',
                header: 'Leave Type Name',
                accessorKey: 'name',
                sortable: true,
                cell: ({ row }) => (
                  <div className="flex items-center gap-2 font-bold text-foreground">
                    <span>{row.name}</span>
                    <Badge variant="outline" className="font-mono text-[9px]">
                      {row.code}
                    </Badge>
                  </div>
                ),
              },
              {
                id: 'annualQuotaDays',
                header: 'Annual Quota',
                accessorKey: 'annualQuotaDays',
                align: 'center',
                sortable: true,
                cell: ({ value }) => (
                  <span className="font-extrabold font-mono text-primary">
                    {value} Days
                  </span>
                ),
              },
              {
                id: 'carryForwardLimitDays',
                header: 'Rollover Limit',
                accessorKey: 'carryForwardLimitDays',
                align: 'center',
                sortable: true,
                cell: ({ value }) => <span className="font-mono">{value} Days</span>,
              },
              {
                id: 'advanceNoticeDays',
                header: 'Advance Notice',
                accessorKey: 'advanceNoticeDays',
                align: 'center',
                sortable: true,
                cell: ({ value }) => <span className="font-mono">{value} Days</span>,
              },
              {
                id: 'isPaid',
                header: 'Type',
                accessorKey: 'isPaid',
                align: 'center',
                sortable: true,
                cell: ({ value }) =>
                  value ? (
                    <Badge className="bg-emerald-600 text-white text-[10px] font-bold">Paid</Badge>
                  ) : (
                    <Badge variant="outline" className="text-amber-600 dark:text-amber-400 text-[10px] font-bold">Unpaid</Badge>
                  ),
              },
              {
                id: 'requireMedicalCertificate',
                header: 'Medical Note',
                accessorKey: 'requireMedicalCertificate',
                align: 'center',
                sortable: true,
                cell: ({ value }) =>
                  value ? (
                    <Badge className="bg-rose-500 text-white text-[10px]">Required</Badge>
                  ) : (
                    <span className="text-muted-foreground text-[10px]">&mdash;</span>
                  ),
              },
              {
                id: 'actions',
                header: 'Actions',
                align: 'right',
                sortable: false,
                cell: ({ row }) => (
                  <div className="flex items-center justify-end gap-1">
                    <Button aria-label="Edit leave type"
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => openEditModal(row)}
                      className="h-7 w-7 p-0 rounded-lg hover:bg-muted cursor-pointer"
                    >
                      <Edit2 className="h-3.5 w-3.5 text-foreground" />
                    </Button>
                    <Button aria-label="Delete leave type"
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => handleDelete(row.id, row.name)}
                      className="h-7 w-7 p-0 rounded-lg text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ),
              },
            ];

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <Card className="border-border shadow-xs">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <CardTitle className="text-base font-extrabold flex items-center gap-2">
              <Calendar className="h-4 w-4 text-primary" />
              Corporate Leave Policy & Quota Categories
            </CardTitle>
            <CardDescription>
              Manage annual leave quotas, rollover limits, medical note requirements, and approval hierarchies
            </CardDescription>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              onClick={openAddModal}
              size="sm"
              variant="outline"
              className="font-bold rounded-xl gap-1 text-xs cursor-pointer"
            >
              <Plus className="h-4 w-4" /> Add Leave Category
            </Button>
            <Button type="submit" size="sm" disabled={isSaving} className="font-bold rounded-xl gap-1.5 cursor-pointer">
              <Save className="h-4 w-4" /> {isSaving ? 'Saving...' : 'Save Policy'}
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-6 text-xs">
          {/* Global Leave Constraints */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 p-4 rounded-2xl border bg-muted/20">
            <Input
              label="Minimum Probation Days Before Eligibility"
              type="number"
              value={rules.minServiceDaysForEligibility}
              onChange={(e) => setRules((p) => ({ ...p, minServiceDaysForEligibility: Number(e.target.value) }))}
            />

            {/*
              Approval is single-tier by policy: the reporting manager's
              decision is final. The second tier was retired along with the HR
              approve/reject actions, so offering "2 Levels" here would leave
              requests parked at "Manager Approved" with no way to finalise them.
            */}
            <div className="space-y-1.5">
              <label className="font-bold text-foreground block">Leave Approval</label>
              <div className="w-full h-9 flex items-center rounded-xl border border-input bg-muted/40 px-3 font-semibold text-muted-foreground">
                Single level — reporting manager
              </div>
              <p className="text-[10px] text-muted-foreground">
                The reporting manager's decision is final. Set by company policy.
              </p>
            </div>

            <div className="flex items-center justify-between p-3 rounded-2xl border bg-card">
              <div>
                <p className="font-bold text-foreground">Allow Negative Leave Balance</p>
                <p className="text-[10px] text-muted-foreground">Employees can borrow future leave days</p>
              </div>
              <input
                type="checkbox"
                checked={rules.allowNegativeBalance}
                onChange={(e) => setRules((p) => ({ ...p, allowNegativeBalance: e.target.checked }))}
                className="rounded border-input text-primary focus:ring-primary h-4 w-4 cursor-pointer"
              />
            </div>
          </div>

          {/* Leave year and carry-forward */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-2xl border bg-muted/20">
            <div className="space-y-1.5">
              <span className="font-bold text-foreground block">Leave Year</span>
              <div className="w-full h-9 flex items-center rounded-xl border border-input bg-muted/40 px-3 font-semibold text-muted-foreground">
                January – December (calendar year)
              </div>
              <p className="text-[10px] text-muted-foreground">
                Balances reset each 1 January. Payroll and tax keep the April–March financial year.
              </p>
            </div>
            <Input
              label="Carry-forward From Year"
              type="number"
              inputMode="numeric"
              min={2000}
              step={1}
              placeholder="Not set up"
              value={carryFromYear}
              onChange={(e) => { setCarryFromYear(e.target.value); setCarryFromYearError(''); }}
              error={carryFromYearError}
              helperText={carryFromYear.trim()
                ? `Record each employee's days carried into ${carryFromYear.trim()} on Leave › Balances; later years carry forward automatically.`
                : 'Blank: no carry-forward is applied. Set the first year whose opening balances HR will record.'}
            />
          </div>

          {/* Leave Categories Table with EnterpriseDataTable */}
          <EnterpriseDataTable
            data={rules.leaveTypes}
            columns={tableColumns}
            selectable
            exportFileName="leave_types_policy"
            exportTitle="Corporate Leave Categories Policy"
            searchPlaceholder="Search leave categories..."
          />
        </CardContent>
      </Card>

      {/* Add / Edit: the shared Dialog (dialog role, focus kept inside, Escape closes). */}
      <Dialog
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editingId ? 'Edit Leave Category' : 'Add Leave Category'}
        description="Configure annual quota, notice, and pay status"
        maxWidth="md"
      >
            <div className="space-y-4 text-xs">
              <Input
                label="Leave Name *"
                placeholder="e.g. Bereavement Leave"
                value={name}
                onChange={(e) => setName(e.target.value)}
                error={fieldErrors.name}
                required
              />

              <Input
                label="Leave Code *"
                placeholder="e.g. BEREAVEMENT"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                error={fieldErrors.code}
                required
              />

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Input
                  label="Annual Quota (days)"
                  type="number"
                  min={0}
                  max={365}
                  step="0.5"
                  value={annualQuotaDays}
                  onChange={(e) => setAnnualQuotaDays(e.target.value)}
                  error={fieldErrors.annualQuotaDays}
                />
                <Input
                  label="Carry-forward Cap (days)"
                  type="number"
                  min={0}
                  max={365}
                  step="0.5"
                  value={carryForwardLimitDays}
                  onChange={(e) => setCarryForwardLimitDays(e.target.value)}
                  error={fieldErrors.carryForwardLimitDays}
                  helperText="Most unused days that may accumulate"

                />
                <Input
                  label="Notice (days)"
                  type="number"
                  min={0}
                  max={365}
                  step="1"
                  value={advanceNoticeDays}
                  onChange={(e) => setAdvanceNoticeDays(e.target.value)}
                  error={fieldErrors.advanceNoticeDays}
                />
              </div>

              <div className="space-y-2 pt-2 border-t border-border">
                <label className="flex items-center justify-between p-2.5 rounded-xl border bg-muted/20 cursor-pointer">
                  <span className="font-bold text-foreground">Paid Leave Category</span>
                  <input
                    type="checkbox"
                    checked={isPaid}
                    onChange={(e) => setIsPaid(e.target.checked)}
                    className="rounded text-primary h-4 w-4"
                  />
                </label>

                <label className="flex items-center justify-between p-2.5 rounded-xl border bg-muted/20 cursor-pointer">
                  <span className="font-bold text-foreground">Allow Cash Encashment</span>
                  <input
                    type="checkbox"
                    checked={allowEncashment}
                    onChange={(e) => setAllowEncashment(e.target.checked)}
                    className="rounded text-primary h-4 w-4"
                  />
                </label>

                <label className="flex items-center justify-between p-2.5 rounded-xl border bg-muted/20 cursor-pointer">
                  <span className="font-bold text-foreground">Require Medical Certificate</span>
                  <input
                    type="checkbox"
                    checked={requireMedicalCertificate}
                    onChange={(e) => setRequireMedicalCertificate(e.target.checked)}
                    className="rounded text-primary h-4 w-4"
                  />
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
                <Button type="button" variant="outline" size="sm" onClick={() => setIsModalOpen(false)} className="rounded-xl">
                  Cancel
                </Button>
                <Button type="button" size="sm" onClick={handleModalSubmit} className="rounded-xl font-bold">
                  {editingId ? 'Save Changes' : 'Add Category'}
                </Button>
              </div>
            </div>
      </Dialog>
    </form>
  );
};
