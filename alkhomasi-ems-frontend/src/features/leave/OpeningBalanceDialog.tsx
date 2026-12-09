import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { leaveService, type OpeningBalanceRow } from '../../services/leave.service';
import { queryKeys } from '../../lib/queryKeys';
import { useToast } from '../../context/ToastContext';
import { Dialog } from '../../components/ui/Dialog';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Alert } from '../../components/ui/Alert';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { StateView } from '../../components/common/StateView';
import { formatDate } from '../../lib/utils';
import type { LeaveOpeningBalance, LeaveOpeningBalances } from '../../types/leave';
import type { ApiError } from '../../services/types/api';

interface OpeningBalanceDialogProps {
  isOpen: boolean;
  onClose: () => void;
  employeeId: string;
}

type Draft = Record<string, { days: string; note: string }>;

/** A day count the server will accept for this limit: 0..limit in whole or half days. */
export function openingDaysProblem(value: string, limit: number): string | null {
  if (value.trim() === '') return 'Enter the days carried in (0 if none).';
  const n = Number(value);
  if (!Number.isFinite(n)) return 'Enter a number of days.';
  if (n < 0 || n > limit) return `Days must be from 0 to ${limit} (the carry-forward limit).`;
  if (!Number.isInteger(n * 2)) return 'Days must be in whole or half days.';
  return null;
}

/**
 * HR records the days an employee carried INTO the carry-forward start year,
 * per carry-forward type. Later years carry forward on their own; without a
 * record the start year reads "not recorded" everywhere, never 0.
 */
export const OpeningBalanceDialog: React.FC<OpeningBalanceDialogProps> = ({ isOpen, onClose, employeeId }) => {
  const queryClient = useQueryClient();
  const { addToast } = useToast();
  const [clearing, setClearing] = useState<LeaveOpeningBalance | null>(null);

  const { data, dataUpdatedAt, isLoading, isError, error, refetch } = useQuery({
    queryKey: queryKeys.leave.openingBalances(employeeId),
    queryFn: () => leaveService.getOpeningBalances(employeeId),
    enabled: isOpen && Boolean(employeeId),
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.leave.all });

  const clear = useMutation({
    meta: { suppressToast: true },
    mutationFn: (record: LeaveOpeningBalance) => leaveService.clearOpeningBalance(record.id),
    onSuccess: () => {
      refresh();
      setClearing(null);
      addToast('Opening carry-forward cleared; it now reads as not recorded', 'info');
    },
    onError: (err: Error) => addToast(err.message || 'The opening balance could not be cleared', 'error'),
  });

  const year = data?.carryForwardFromYear;

  return (
    <>
      <Dialog
        isOpen={isOpen}
        onClose={onClose}
        title="Record opening carry-forward"
        description={data ? `${data.employeeName}${data.employeeCode ? ` (${data.employeeCode})` : ''}${year ? ` · days carried into ${year}` : ''}` : undefined}
        maxWidth="lg"
      >
        <StateView
          isLoading={isLoading}
          isError={isError}
          errorMessage={error instanceof Error ? error.message : undefined}
          onRetry={() => refetch()}
        >
          {data && !year && (
            <Alert
              type="warning"
              title="Carry-forward: not set up"
              message="Set the carry-forward start year in Settings › Leave Rules first. Until then no carry-forward is applied to anyone."
            />
          )}
          {data && year && !data.needsOpeningBalance && (
            <Alert
              type="info"
              message={`${data.employeeName} joined on ${data.joinDate ? formatDate(data.joinDate) : '—'}, so nothing carries into ${year}. Their carry-forward starts from their first leave year; nothing needs recording.`}
            />
          )}
          {data && year && data.needsOpeningBalance && (
            // Keyed on the fetch, so the fields start from what the server holds after every save or clear.
            <OpeningBalanceForm key={dataUpdatedAt} data={data} year={year} employeeId={employeeId} onClose={onClose} onClear={setClearing} />
          )}
        </StateView>
      </Dialog>

      <ConfirmDialog
        isOpen={Boolean(clearing)}
        onClose={() => setClearing(null)}
        onConfirm={() => { if (clearing) clear.mutate(clearing); }}
        title="Clear the opening balance?"
        description={`The ${clearing?.leaveType ?? ''} days carried into ${clearing?.year ?? ''} will read as not recorded, and that type's balance will count the quota only until it is recorded again.`}
        confirmText="Clear"
        variant="danger"
        isLoading={clear.isPending}
      />
    </>
  );
};

interface OpeningBalanceFormProps {
  data: LeaveOpeningBalances;
  year: number;
  employeeId: string;
  onClose: () => void;
  onClear: (record: LeaveOpeningBalance) => void;
}

const OpeningBalanceForm: React.FC<OpeningBalanceFormProps> = ({ data, year, employeeId, onClose, onClear }) => {
  const queryClient = useQueryClient();
  const { addToast } = useToast();
  const [draft, setDraft] = useState<Draft>(() => Object.fromEntries(data.types.map((t) => [t.leaveType, {
    days: t.record ? String(t.record.days) : '',
    note: t.record?.note ?? '',
  }])));
  const [errors, setErrors] = useState<Record<string, string>>({});

  const save = useMutation({
    meta: { suppressToast: true },
    mutationFn: async () => {
      const changed = data.types.filter((t) => {
        const d = draft[t.leaveType];
        return d && d.days.trim() !== '' && (String(t.record?.days ?? '') !== d.days.trim() || (t.record?.note ?? '') !== d.note.trim());
      });
      if (changed.length === 1) {
        const [t] = changed;
        await leaveService.setOpeningBalance({
          employeeId, year, leaveType: t.leaveType, days: Number(draft[t.leaveType].days), note: draft[t.leaveType].note,
        });
      } else if (changed.length > 1) {
        // Several types at once go through the all-or-nothing path.
        await leaveService.bulkSetOpeningBalances(year, changed.map((t) => ({
          employeeCode: data.employeeCode, leaveType: t.leaveType, days: draft[t.leaveType].days.trim(), note: draft[t.leaveType].note.trim(),
        })));
      }
      return changed.length;
    },
    onSuccess: (count) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.leave.all });
      addToast(count ? `Opening carry-forward saved for ${data.employeeName} (${count} leave type${count === 1 ? '' : 's'})` : 'Nothing changed', count ? 'success' : 'info');
      if (count) onClose();
    },
    onError: (err: Error) => addToast(err.message || 'The opening balance could not be saved', 'error'),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    const next: Record<string, string> = {};
    for (const t of data.types) {
      const d = draft[t.leaveType];
      // Blank on a type with no record leaves it not recorded; blank on a recorded one needs Clear.
      if (!d || (d.days.trim() === '' && !t.record)) continue;
      const problem = openingDaysProblem(d.days, t.carryForwardLimitDays);
      if (problem) next[t.leaveType] = problem;
    }
    setErrors(next);
    if (Object.keys(next).length) return;
    save.mutate();
  };

  return (
    <form onSubmit={submit} className="space-y-4 text-xs" noValidate>
      <p className="text-muted-foreground">
        Enter the unused days {data.employeeName} carried into {year} from before the system tracked leave, as of 1 January {year}.
        Later years carry forward automatically (up to each type&apos;s limit).
      </p>
      {data.types.length === 0 && <p className="text-muted-foreground">No leave type carries forward (every limit is 0).</p>}
      {data.types.map((t) => (
        <div key={t.leaveType} className="rounded-xl border p-3 space-y-2" data-testid={`opening-${t.leaveType}`}>
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-foreground">{t.leaveTypeName}</span>
            <span className="text-[11px] text-muted-foreground">
              {t.record
                ? `Recorded by ${t.record.recordedByName || '—'}${t.record.recordedAt ? ` on ${formatDate(String(t.record.recordedAt).slice(0, 10))}` : ''}`
                : 'Not recorded'}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input
              label={`Days carried into ${year}`}
              type="number"
              inputMode="decimal"
              min={0}
              max={t.carryForwardLimitDays}
              step="0.5"
              placeholder="Not recorded"
              value={draft[t.leaveType]?.days ?? ''}
              onChange={(e) => setDraft((p) => ({ ...p, [t.leaveType]: { ...(p[t.leaveType] ?? { note: '' }), days: e.target.value } }))}
              error={errors[t.leaveType]}
              helperText={`0 to ${t.carryForwardLimitDays} days`}
            />
            <div className="sm:col-span-2">
              <Input
                label="Note (optional)"
                maxLength={500}
                placeholder="e.g. From the 2025 leave register"
                value={draft[t.leaveType]?.note ?? ''}
                onChange={(e) => setDraft((p) => ({ ...p, [t.leaveType]: { ...(p[t.leaveType] ?? { days: '' }), note: e.target.value } }))}
              />
            </div>
          </div>
          {t.record && (
            <Button type="button" variant="ghost" size="sm" className="text-destructive" onClick={() => onClear(t.record!)}>
              Clear recorded balance
            </Button>
          )}
        </div>
      ))}
      <div className="flex items-center justify-end gap-2 pt-3 border-t">
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" isLoading={save.isPending} disabled={save.isPending || data.types.length === 0}>Save opening balance</Button>
      </div>
    </form>
  );
};

/** Parses pasted or uploaded CSV: `employeeCode,leaveType,days[,note]`, header optional. */
export function parseOpeningCsv(text: string): OpeningBalanceRow[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const split = (line: string) => {
    const out: string[] = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (quoted && line[i + 1] === '"') { cur += '"'; i += 1; } else quoted = !quoted;
      } else if (ch === ',' && !quoted) { out.push(cur.trim()); cur = ''; } else cur += ch;
    }
    out.push(cur.trim());
    return out;
  };
  const rows = lines.map(split);
  if (rows.length && /employee/i.test(rows[0][0] ?? '')) rows.shift();
  return rows.map(([employeeCode = '', leaveType = '', days = '', ...rest]) => ({
    employeeCode, leaveType, days, note: rest.join(',').trim(),
  }));
}

interface BulkOpeningBalanceDialogProps {
  isOpen: boolean;
  onClose: () => void;
  year: number;
}

/** Go-live load: every row is saved, or none, with each problem listed by row. */
export const BulkOpeningBalanceDialog: React.FC<BulkOpeningBalanceDialogProps> = ({ isOpen, onClose, year }) => {
  const queryClient = useQueryClient();
  const { addToast } = useToast();
  const [text, setText] = useState('');
  const [rowErrors, setRowErrors] = useState<string[]>([]);
  const rows = parseOpeningCsv(text);

  const upload = useMutation({
    meta: { suppressToast: true },
    mutationFn: () => leaveService.bulkSetOpeningBalances(year, rows),
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.leave.all });
      addToast(`${saved.length} opening carry-forward balance(s) recorded for ${year}`, 'success');
      setText('');
      setRowErrors([]);
      onClose();
    },
    onError: (err: Error) => {
      const items = (err as ApiError).errors ?? [];
      setRowErrors(items.map((i) => i.message ?? '').filter(Boolean));
      addToast(err.message || 'The opening balances could not be saved', 'error');
    },
  });

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) setText(await file.text());
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title="Upload opening carry-forward"
      description={`Days each employee carried into ${year}, for go-live. All rows are saved, or none.`}
      maxWidth="lg"
    >
      <div className="space-y-3 text-xs">
        <p className="text-muted-foreground">
          One row per employee and leave type: <code className="font-mono">employeeCode,leaveType,days,note</code> (header optional),
          for example <code className="font-mono">AK-0007,EL,6,From the 2025 register</code>.
        </p>
        <label htmlFor="opening-csv-file" className="font-bold text-foreground block">CSV file</label>
        <input id="opening-csv-file" type="file" accept=".csv,text/csv" onChange={onFile} className="text-xs" />
        <label htmlFor="opening-csv-text" className="font-bold text-foreground block">Or paste the rows</label>
        <textarea
          id="opening-csv-text"
          rows={6}
          value={text}
          onChange={(e) => { setText(e.target.value); setRowErrors([]); }}
          className="w-full rounded-md border border-input bg-background p-2.5 text-xs font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          placeholder="employeeCode,leaveType,days,note"
        />
        <p className="text-muted-foreground">{rows.length} row(s) ready.</p>
        {rowErrors.length > 0 && (
          <div role="alert" className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 max-h-40 overflow-y-auto">
            <p className="font-bold text-rose-900 dark:text-rose-200 mb-1">Nothing was saved. Fix these rows and upload again:</p>
            <ul className="list-disc pl-4 space-y-0.5 text-rose-900 dark:text-rose-200">
              {rowErrors.map((m, i) => <li key={i}>{m}</li>)}
            </ul>
          </div>
        )}
        <div className="flex items-center justify-end gap-2 pt-3 border-t">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="button" isLoading={upload.isPending} disabled={!rows.length || upload.isPending} onClick={() => upload.mutate()}>
            Save {rows.length || ''} row(s)
          </Button>
        </div>
      </div>
    </Dialog>
  );
};
