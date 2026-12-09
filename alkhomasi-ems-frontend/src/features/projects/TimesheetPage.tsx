import React, { useMemo, useState } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, Save, Send } from 'lucide-react';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { StateView } from '../../components/common/StateView';
import { shiftDateKey, todayKey } from '../../config/locale';
import { formatDate } from '../../lib/utils';
import { projectsService } from '../../services/projects.service';
import type { SaveTimesheetLine, TimesheetLine, TimesheetWeek } from '../../types/projects';
import { useProjectMutation, useTimesheetWeek } from './useProjectsData';
import { dayHeader, lineStatusVariant, mondayOf } from './projectFormat';

type Grid = Record<string, Record<string, string>>;

const LOCKED = ['Submitted', 'Approved'];

function gridOf(week: TimesheetWeek | undefined): Grid {
  const grid: Grid = {};
  for (const line of week?.timesheet?.lines ?? []) {
    grid[line.projectId] = Object.fromEntries(line.entries.map((e) => [e.date, String(e.hours)]));
  }
  return grid;
}

const parseHours = (v: string | undefined) => (v === undefined || v.trim() === '' ? 0 : Number(v));
const validHours = (v: string | undefined) => {
  const n = parseHours(v);
  return Number.isFinite(n) && n >= 0 && n <= 24 && Number.isInteger(n * 4);
};

/** My weekly timesheet: projects × days, saved as a draft and submitted per project for approval. */
export const TimesheetPage: React.FC = () => {
  const [weekStart, setWeekStart] = useState(() => mondayOf(todayKey()));
  const week = useTimesheetWeek(weekStart);
  const [edits, setEdits] = useState<{ key: string; grid: Grid } | null>(null);
  const dataKey = `${weekStart}|${week.data?.timesheet?.id ?? 'new'}|${week.dataUpdatedAt}`;
  const grid = edits && edits.key === dataKey ? edits.grid : gridOf(week.data);
  const setCell = (projectId: string, date: string, value: string) =>
    setEdits({ key: dataKey, grid: { ...grid, [projectId]: { ...(grid[projectId] ?? {}), [date]: value } } });

  const linesById = useMemo(() => new Map((week.data?.timesheet?.lines ?? []).map((l) => [l.projectId, l])), [week.data]);
  const rows = useMemo(() => {
    const out = new Map<string, { projectId: string; code: string; name: string; clientName: string; openDays: string[]; line?: TimesheetLine }>();
    for (const p of week.data?.projects ?? []) out.set(p.projectId, { projectId: p.projectId, code: p.code, name: p.name, clientName: p.clientName, openDays: p.openDays, line: linesById.get(p.projectId) });
    for (const l of week.data?.timesheet?.lines ?? []) {
      if (!out.has(l.projectId)) out.set(l.projectId, { projectId: l.projectId, code: l.projectCode, name: l.projectName, clientName: '', openDays: [], line: l });
    }
    return [...out.values()];
  }, [week.data, linesById]);

  const days = week.data?.days ?? [];
  const warningsByDay = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const w of week.data?.warnings ?? []) m.set(w.date, [...(m.get(w.date) ?? []), w.detail]);
    return m;
  }, [week.data]);
  const dayTotal = (d: string) => rows.reduce((s, r) => s + (validHours(grid[r.projectId]?.[d]) ? parseHours(grid[r.projectId]?.[d]) : 0), 0);
  const rowTotal = (projectId: string) => days.reduce((s, d) => s + (validHours(grid[projectId]?.[d]) ? parseHours(grid[projectId]?.[d]) : 0), 0);
  const invalidCells = rows.some((r) => days.some((d) => !validHours(grid[r.projectId]?.[d])));
  const overDays = days.filter((d) => dayTotal(d) > 24);
  const flaggedWithHours = days.filter((d) => warningsByDay.has(d) && dayTotal(d) > 0);

  const payload = (): SaveTimesheetLine[] => rows
    .filter((r) => !LOCKED.includes(r.line?.status ?? ''))
    .map((r) => ({
      projectId: r.projectId,
      note: r.line?.note ?? '',
      entries: days.filter((d) => parseHours(grid[r.projectId]?.[d]) > 0).map((d) => ({ date: d, hours: parseHours(grid[r.projectId]?.[d]), note: '' })),
    }))
    .filter((l) => l.entries.length > 0 || linesById.has(l.projectId))
    // Locked lines are sent unchanged so the server keeps them.
    .concat(rows.filter((r) => LOCKED.includes(r.line?.status ?? '')).map((r) => ({
      projectId: r.projectId, note: r.line?.note ?? '', entries: (r.line?.entries ?? []).map((e) => ({ date: e.date, hours: e.hours, note: e.note })),
    })));

  const save = useProjectMutation((lines: SaveTimesheetLine[]) => projectsService.saveWeek(weekStart, lines),
    { success: 'Timesheet saved as a draft', failure: 'Could not save the timesheet', invalidate: [['timesheets']] });
  const submit = useProjectMutation(async () => {
    await projectsService.saveWeek(weekStart, payload());
    return projectsService.submitWeek(weekStart);
  }, { success: 'Hours submitted for approval', failure: 'Could not submit the timesheet', invalidate: [['timesheets'], ['projects']] });

  const editable = rows.some((r) => !LOCKED.includes(r.line?.status ?? '') && r.openDays.length > 0);
  const hasDraft = rows.some((r) => !LOCKED.includes(r.line?.status ?? '') && rowTotal(r.projectId) > 0);
  const total = days.reduce((s, d) => s + dayTotal(d), 0);
  const isThisWeek = weekStart === mondayOf(todayKey());
  // Unsaved cells are lost when the week changes, so ask first.
  const saved = gridOf(week.data);
  const dirty = Boolean(edits && edits.key === dataKey) && rows.some((r) => days.some((d) => parseHours(grid[r.projectId]?.[d]) !== parseHours(saved[r.projectId]?.[d])));
  const goToWeek = (next: string) => {
    if (dirty && !window.confirm('You have hours that are not saved. Leave this week and discard them?')) return;
    setEdits(null);
    setWeekStart(next);
  };

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: 'Projects', href: '/projects' }, { label: 'My Timesheet' }]} />
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-foreground">My Timesheet</h1>
          <p className="text-xs text-muted-foreground mt-1">Hours per project per day, in quarter hours. Each project&apos;s manager approves that project&apos;s line.</p>
        </div>
        <div className="flex items-center gap-2">
          <Button aria-label="Previous week" size="sm" variant="outline" onClick={() => goToWeek(shiftDateKey(weekStart, -7))}><ChevronLeft className="h-4 w-4" /></Button>
          <span className="text-sm font-bold whitespace-nowrap" data-testid="timesheet-week">{formatDate(weekStart)} – {formatDate(shiftDateKey(weekStart, 6))}</span>
          <Button aria-label="Next week" size="sm" variant="outline" disabled={isThisWeek} onClick={() => goToWeek(shiftDateKey(weekStart, 7))}><ChevronRight className="h-4 w-4" /></Button>
          {!isThisWeek && <Button size="sm" variant="ghost" onClick={() => goToWeek(mondayOf(todayKey()))}>This week</Button>}
        </div>
      </div>

      <StateView isLoading={week.isLoading} isError={week.isError} errorMessage={week.error instanceof Error ? week.error.message : undefined}
        isEmpty={rows.length === 0} emptyTitle="No projects this week" emptyMessage="You are not assigned to any project during this week, so there is nothing to record."
        onRetry={() => { void week.refetch(); }}>
        <div className="overflow-x-auto rounded-2xl border bg-card">
          <table className="w-full text-xs" data-testid="timesheet-grid">
            <thead>
              <tr className="text-left text-muted-foreground border-b">
                <th className="p-2 font-bold min-w-[200px]">Project</th>
                {days.map((d) => {
                  const h = dayHeader(d);
                  const warn = warningsByDay.get(d);
                  return (
                    <th key={d} className="p-2 font-bold text-center min-w-[72px]">
                      <div>{h.weekday}</div><div className="font-normal">{h.date}</div>
                      {warn && <div title={warn.join('; ')} className="text-amber-600 dark:text-amber-400 flex justify-center" aria-label={warn.join('; ')}><AlertTriangle className="h-3.5 w-3.5" /></div>}
                    </th>
                  );
                })}
                <th className="p-2 font-bold text-right">Total</th>
                <th className="p-2 font-bold">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const locked = LOCKED.includes(r.line?.status ?? '');
                return (
                  <tr key={r.projectId} className="border-b border-border/50 align-top" data-testid="timesheet-row">
                    <td className="p-2"><span className="font-mono text-muted-foreground">{r.code}</span> <span className="font-bold text-foreground">{r.name}</span>
                      {r.clientName && <div className="text-[10px] text-muted-foreground">{r.clientName}</div>}
                      {r.line?.status === 'Rejected' && r.line.decisionComment && (
                        <div className="text-[10px] text-destructive mt-1">Rejected by {r.line.decidedBy}: {r.line.decisionComment}</div>
                      )}
                      {r.line?.status === 'Draft' && r.line.decidedBy && r.line.decisionComment && (
                        <div className="text-[10px] text-amber-700 dark:text-amber-300 mt-1">Reopened by {r.line.decidedBy}: {r.line.decisionComment}</div>
                      )}
                    </td>
                    {days.map((d) => {
                      const open = r.openDays.includes(d);
                      const value = grid[r.projectId]?.[d] ?? '';
                      return (
                        <td key={d} className="p-1 text-center">
                          <input
                            aria-label={`${r.code} ${dayHeader(d).weekday} ${dayHeader(d).date}`}
                            type="number" min={0} max={24} step={0.25} inputMode="decimal"
                            className={`w-16 h-8 rounded-md border text-center text-sm bg-background disabled:opacity-40 disabled:cursor-not-allowed ${validHours(value) ? 'border-input' : 'border-destructive'}`}
                            value={value} disabled={locked || !open}
                            title={!open ? 'Not assigned on this day, or the day has not come yet' : locked ? `${r.line?.status}: not editable` : undefined}
                            onChange={(e) => setCell(r.projectId, d, e.target.value)}
                          />
                        </td>
                      );
                    })}
                    <td className="p-2 text-right font-mono font-bold">{rowTotal(r.projectId)} h</td>
                    <td className="p-2">{r.line ? <Badge variant={lineStatusVariant(r.line.status)} className="text-[10px]">{r.line.status}</Badge> : <span className="text-muted-foreground">Not started</span>}</td>
                  </tr>
                );
              })}
              <tr className="font-bold">
                <td className="p-2">Day total</td>
                {days.map((d) => <td key={d} className={`p-2 text-center font-mono ${dayTotal(d) > 24 ? 'text-destructive' : dayTotal(d) === 0 ? 'text-muted-foreground' : ''}`}>{dayTotal(d) === 0 ? '—' : dayTotal(d)}</td>)}
                <td className="p-2 text-right font-mono" data-testid="timesheet-total">{total} h</td>
                <td />
              </tr>
            </tbody>
          </table>
        </div>
        {invalidCells && <p className="text-xs text-destructive">Hours are recorded in quarter hours (0.25, 0.5, 0.75), from 0 to 24.</p>}
        {overDays.length > 0 && <p className="text-xs text-destructive">{overDays.map((d) => formatDate(d)).join(', ')}: more than 24 hours in a day.</p>}
        {flaggedWithHours.length > 0 && (
          <p className="text-xs text-amber-700 dark:text-amber-300 flex items-center gap-1.5"><AlertTriangle className="h-3.5 w-3.5" />
            Hours are recorded on {flaggedWithHours.map((d) => `${formatDate(d)} (${(warningsByDay.get(d) ?? []).join('; ')})`).join(', ')}. You can still submit; your project manager will see this.</p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" className="gap-1.5" disabled={!editable || invalidCells || overDays.length > 0} isLoading={save.isPending}
            onClick={() => save.mutate(payload())}><Save className="h-4 w-4" /> Save draft</Button>
          <Button className="gap-1.5" disabled={!hasDraft || invalidCells || overDays.length > 0} isLoading={submit.isPending}
            onClick={() => submit.mutate(undefined)}><Send className="h-4 w-4" /> Submit for approval</Button>
        </div>
      </StateView>
    </div>
  );
};

export default TimesheetPage;
