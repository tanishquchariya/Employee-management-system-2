import React from 'react';
import { Archive, ShieldAlert, Download, RefreshCw, Scale } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import { Badge } from '../../../components/ui/Badge';
import { Alert } from '../../../components/ui/Alert';
import { useToast } from '../../../context/ToastContext';
import { auditService, type RetentionPreview } from '../../../services/audit.service';
import { auditRetentionSchema, RETENTION_CATEGORY_KEYS } from '../../../validation/settings.validator';
import type { AuditRetentionSettings, RetentionCategoryOverride } from '../../../types/settings';

/**
 * Audit retention policy.
 *
 * Two things about this screen are deliberate and would be easy to "fix" into
 * something worse.
 *
 * 1. THE PERIOD FIELD IS EMPTY, NOT PRE-FILLED. A blank field that says "not
 *    set" is honest; a field pre-filled with 365 reads as a policy somebody
 *    chose. The day a purge exists, that unchosen number is what would delete
 *    six years of payroll history. So no default, and the banner says plainly
 *    that no policy is in force.
 *
 * 2. "WOULD BE REMOVED" SHOWS A DASH, NOT A ZERO, when it is not determined.
 *    "Nothing would be removed" and "we have not worked out what would be
 *    removed" are different facts, and a 0 standing for the second is a
 *    reassuring wrong number.
 *
 * Nothing on this screen deletes anything. Deletion is refused at three
 * independent layers — see `modules/audit/retention.js` on the server — and the
 * refusal reasons shown here come from the gate itself rather than from a
 * second list kept in the browser.
 */

const ARCHIVE_OPTIONS = [
  { value: '', label: 'Not set — no policy is in force' },
  { value: 'RETAIN_INDEFINITELY', label: 'Retain indefinitely (nothing is ever removed)' },
  { value: 'ARCHIVE_THEN_DELETE', label: 'Archive, then remove from the live collection' },
  { value: 'DELETE_AFTER_PERIOD', label: 'Remove after the retention period' },
];

/** A number input that shows BLANK for 0, because 0 means unset here. */
const DayInput: React.FC<{
  label: string;
  value: number;
  onChange: (next: number) => void;
  hint?: string;
}> = ({ label, value, onChange, hint }) => (
  <div>
    <Input
      type="number"
      min={0}
      max={36500}
      label={label}
      placeholder="Not set"
      value={value === 0 ? '' : String(value)}
      onChange={(e) => onChange(Number(e.target.value) || 0)}
    />
    {hint && <p className="mt-1 text-[10px] text-muted-foreground">{hint}</p>}
  </div>
);

const fmt = (n: number) => n.toLocaleString('en-IN');

interface AuditRetentionTabProps {
  data: AuditRetentionSettings;
  onSave: (data: AuditRetentionSettings) => Promise<void>;
}

export const AuditRetentionTab: React.FC<AuditRetentionTabProps> = ({ data, onSave }) => {
  const { addToast } = useToast();
  const [form, setForm] = React.useState<AuditRetentionSettings>(data);
  const [saving, setSaving] = React.useState(false);
  const [preview, setPreview] = React.useState<RetentionPreview | null>(null);
  const [loadingPreview, setLoadingPreview] = React.useState(true);

  const settlePreview = React.useCallback(
    (request: Promise<RetentionPreview>) =>
      request.then(setPreview, () => {
        addToast({
          title: 'Could not read the trail',
          message: 'The affected-rows preview is unavailable. Nothing was changed.',
          type: 'error',
        });
      }).finally(() => setLoadingPreview(false)),
    [addToast]
  );

  const loadPreview = React.useCallback(async () => {
    setLoadingPreview(true);
    await settlePreview(auditService.getRetentionPreview());
  }, [settlePreview]);

  // Initial load: loading already starts as true, so nothing is set synchronously here.
  React.useEffect(() => { void settlePreview(auditService.getRetentionPreview()); }, [settlePreview]);

  const overrideFor = (category: string): RetentionCategoryOverride =>
    form.categoryOverrides.find((o) => o.category === category)
    ?? { category, retentionPeriodDays: 0, retainIndefinitely: false, statutoryFloorDays: 0 };

  const setOverride = (category: string, patch: Partial<RetentionCategoryOverride>) => {
    setForm((prev) => {
      const next = [...prev.categoryOverrides];
      const at = next.findIndex((o) => o.category === category);
      const merged = { ...overrideFor(category), ...patch };
      /* An all-default override is removed rather than stored. A document full
       * of no-op overrides makes the policy unreadable. */
      const isNoop = !merged.retentionPeriodDays && !merged.retainIndefinitely && !merged.statutoryFloorDays;
      if (at === -1) { if (!isNoop) next.push(merged); } else if (isNoop) next.splice(at, 1); else next[at] = merged;
      return { ...prev, categoryOverrides: next };
    });
  };

  const handleSave = async () => {
    const parsed = auditRetentionSchema.safeParse(form);
    if (!parsed.success) {
      addToast({
        title: 'Policy not saved',
        message: parsed.error.issues[0]?.message ?? 'The retention policy is not valid.',
        type: 'error',
      });
      return;
    }
    setSaving(true);
    try {
      await onSave(form);
      /* Re-read: the preview's figures depend on the policy just saved. */
      await loadPreview();
    } finally {
      setSaving(false);
    }
  };

  const refusal = preview?.purgeRefusal;

  return (
    <div className="space-y-6">
      {/*
        The headline. Whatever is configured below, nothing is removed — and
        this says so before the administrator starts choosing periods, rather
        than after they have saved one and assumed it took effect.
      */}
      {refusal?.refused && (
        <Alert
          type="warning"
          title="This policy is recorded. Nothing is removed."
          message={`${refusal.message ?? ''} ${refusal.reasons.length} reason(s) below must be settled before any audit row could ever be removed, and removal additionally requires a code change to the append-only hooks.`}
        />
      )}

      {refusal?.refused && refusal.reasons.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm flex items-center gap-2">
              <ShieldAlert className="h-4 w-4" /> Why nothing would be removed
            </CardTitle>
            <CardDescription className="text-xs">
              Read from the server-side gate, not from a list kept in this screen.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2">
              {refusal.reasons.map((reason) => (
                <li key={reason} className="flex gap-2 text-xs text-muted-foreground">
                  <span className="text-amber-600 dark:text-amber-400 shrink-0">•</span>
                  <span>{reason}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {/* ---------- the policy ---------- */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm flex items-center gap-2">
            <Archive className="h-4 w-4" /> Retention policy
          </CardTitle>
          <CardDescription className="text-xs">
            Unset by default, on purpose. There is no safe default retention period for an audit
            trail: a wrong deduction can be recomputed, a deleted record cannot.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <DayInput
            label="Organisation-wide retention period (days)"
            value={form.retentionPeriodDays}
            onChange={(retentionPeriodDays) => setForm((p) => ({ ...p, retentionPeriodDays }))}
            hint="Blank means no policy. Categories below may override it."
          />
          <Select
            label="Archive policy"
            options={ARCHIVE_OPTIONS}
            value={form.archivePolicy}
            onChange={(e) => setForm((p) => ({ ...p, archivePolicy: e.target.value as AuditRetentionSettings['archivePolicy'] }))}
          />
          {form.archivePolicy === 'ARCHIVE_THEN_DELETE' && (
            <div className="sm:col-span-2">
              <Input
                label="Archive destination"
                placeholder="Where archived rows are written"
                value={form.archiveDestination}
                onChange={(e) => setForm((p) => ({ ...p, archiveDestination: e.target.value }))}
              />
              <p className="mt-1 text-[10px] text-amber-700 dark:text-amber-400">
                Archiving is not implemented in this build. Recording a destination does not make
                rows get written to it.
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ---------- per category ---------- */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm flex items-center gap-2">
            <Scale className="h-4 w-4" /> Per category
          </CardTitle>
          <CardDescription className="text-xs">
            A failed sign-in and a payroll approval do not have the same useful life or the same
            statutory minimum. The statutory minimum is a legal determination — this software does
            not supply one.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {(preview?.categories ?? []).map((cat) => {
            const override = overrideFor(cat.category);
            const isUncategorised = !RETENTION_CATEGORY_KEYS.includes(cat.category as never);
            return (
              <div key={cat.category} className="rounded-md border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-foreground">{cat.label}</p>
                    <p className="text-[10px] text-muted-foreground">
                      {fmt(cat.rows)} row(s)
                      {cat.modules.length > 0 && ` · ${cat.modules.join(', ')}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {cat.rowsUnderLegalHold > 0 && (
                      <Badge variant="outline" className="text-[10px]">
                        {fmt(cat.rowsUnderLegalHold)} under legal hold
                      </Badge>
                    )}
                    <Badge variant={cat.wouldBeRemoved === null ? 'outline' : 'destructive'} className="text-[10px]">
                      {/*
                        A DASH, not a zero. "Not determined" and "none" are
                        different answers and must not render the same.
                      */}
                      {cat.wouldBeRemoved === null
                        ? '— would be removed: not determined'
                        : `would be removed: at least ${fmt(cat.wouldBeRemoved)}`}
                    </Badge>
                  </div>
                </div>

                {cat.notDeterminedBecause && (
                  <p className="mt-1 text-[10px] text-muted-foreground">{cat.notDeterminedBecause}</p>
                )}

                {isUncategorised ? (
                  <p className="mt-2 text-[10px] text-amber-700 dark:text-amber-400">
                    These rows carry a module this build does not recognise. They are retained and
                    governed by no policy, deliberately — a period chosen for one category must not
                    be applied to rows that may have nothing to do with it.
                  </p>
                ) : (
                  <div className="mt-3 grid gap-3 sm:grid-cols-3">
                    <DayInput
                      label="Period (days)"
                      value={override.retentionPeriodDays}
                      onChange={(retentionPeriodDays) => setOverride(cat.category, { retentionPeriodDays })}
                      hint="Blank follows the organisation period."
                    />
                    <DayInput
                      label="Statutory minimum (days)"
                      value={override.statutoryFloorDays}
                      onChange={(statutoryFloorDays) => setOverride(cat.category, { statutoryFloorDays })}
                      hint="Requires a legal determination."
                    />
                    <label className="flex items-end gap-2 text-xs pb-2">
                      <input
                        type="checkbox"
                        className="h-4 w-4"
                        checked={override.retainIndefinitely}
                        onChange={(e) => setOverride(cat.category, { retainIndefinitely: e.target.checked })}
                      />
                      <span>Retain indefinitely</span>
                    </label>
                  </div>
                )}
              </div>
            );
          })}
        </CardContent>
      </Card>

      {/* ---------- legal hold ---------- */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm flex items-center gap-2">
            <ShieldAlert className="h-4 w-4" /> Legal hold
          </CardTitle>
          <CardDescription className="text-xs">
            An active hold suspends every retention action. Individual rows can also be held — the
            field exists on the record and the preview counts it — but nothing in this build sets it
            yet.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              className="h-4 w-4"
              checked={form.legalHoldActive}
              onChange={(e) => setForm((p) => ({ ...p, legalHoldActive: e.target.checked }))}
            />
            <span>A legal hold is in force across the whole audit trail</span>
          </label>
          {form.legalHoldActive && (
            <Input
              label="Reason for the hold"
              placeholder="Matter, instruction, or authority"
              value={form.legalHoldReason}
              onChange={(e) => setForm((p) => ({ ...p, legalHoldReason: e.target.value }))}
            />
          )}
          {(preview?.totals.rowsUnderLegalHold ?? 0) > 0 && (
            <p className="text-[10px] text-muted-foreground">
              {fmt(preview!.totals.rowsUnderLegalHold)} individual row(s) are flagged as held and are
              excluded from every figure above.
            </p>
          )}
        </CardContent>
      </Card>

      {/* ---------- export controls ---------- */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm flex items-center gap-2">
            <Download className="h-4 w-4" /> Export controls
          </CardTitle>
          <CardDescription className="text-xs">
            Both are enforced by the export route, not merely stored. Exporting is separately gated
            on the <code>audit.export</code> permission.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              className="h-4 w-4"
              checked={form.exportRequiresReason}
              onChange={(e) => setForm((p) => ({ ...p, exportRequiresReason: e.target.checked }))}
            />
            <span>Require a recorded reason for every audit export</span>
          </label>
          <DayInput
            label="Maximum rows per export"
            value={form.exportMaxRows}
            onChange={(exportMaxRows) => setForm((p) => ({ ...p, exportMaxRows }))}
            hint="Blank uses the system cap of 50,000."
          />
        </CardContent>
      </Card>

      {/* ---------- what is actually in there ---------- */}
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-3">
          <div>
            <CardTitle className="text-sm">What is in the trail now</CardTitle>
            <CardDescription className="text-xs">
              {preview
                ? `${fmt(preview.totals.rows)} row(s). Growth is measured, not projected.`
                : 'Reading the trail…'}
            </CardDescription>
          </div>
          <Button size="sm" variant="outline" onClick={loadPreview} isLoading={loadingPreview}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}>
            Refresh
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {preview && (
            <>
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground mb-2">Age</p>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-left text-muted-foreground">
                        <th className="py-1 pr-3 font-semibold">Category</th>
                        {preview.ageBuckets.map((b) => (
                          <th key={b.id} className="py-1 px-2 font-semibold text-right whitespace-nowrap">{b.label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {preview.categories.filter((c) => c.rows > 0).map((c) => (
                        <tr key={c.category} className="border-t">
                          <td className="py-1 pr-3">{c.label}</td>
                          {preview.ageBuckets.map((b) => (
                            <td key={b.id} className="py-1 px-2 text-right tabular-nums">
                              {fmt(c.ageDistribution[b.id] ?? 0)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground mb-2">
                  Rows written per month
                </p>
                {preview.growth.months.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No rows yet.</p>
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="text-xs">
                        <tbody>
                          <tr>
                            {preview.growth.months.map((m) => (
                              <td key={m.month} className="px-2 py-1 text-center whitespace-nowrap">
                                <span className="block text-[10px] text-muted-foreground">{m.month}</span>
                                <span className="block tabular-nums font-semibold">{fmt(m.rows)}</span>
                              </td>
                            ))}
                          </tr>
                        </tbody>
                      </table>
                    </div>
                    <p className="mt-2 text-[10px] text-muted-foreground">
                      {preview.growth.averageRowsPerMonth === null
                        ? 'Not enough complete months to state an average.'
                        : `Average ${fmt(preview.growth.averageRowsPerMonth)} row(s)/month over ${preview.growth.completeMonthsUsed.join(', ')}.`}
                      {preview.growth.currentMonthPartial
                        && ' The current month is incomplete and is excluded from that average.'}
                    </p>
                  </>
                )}
              </div>

              {preview.totals.unrecognisedModules.length > 0 && (
                <Alert
                  type="info"
                  title="Modules this build does not recognise"
                  message={`${preview.totals.unrecognisedModules.join(', ')} — rows in these modules belong to no retention category and are retained. Add them to config/auditRetention.js to bring them under a policy.`}
                />
              )}
            </>
          )}
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button onClick={handleSave} isLoading={saving}>Save retention policy</Button>
      </div>
    </div>
  );
};

export default AuditRetentionTab;
