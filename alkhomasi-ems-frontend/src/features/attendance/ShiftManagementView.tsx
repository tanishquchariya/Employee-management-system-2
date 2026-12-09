import React, { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Users,
  Plus,
  UserPlus,
  Moon,
  Sun,
  Pencil,
  Trash2,
  Search,
} from 'lucide-react';

import { attendanceService } from '../../services/attendance.service';
import { queryKeys } from '../../lib/queryKeys';
import { useEmployeeOptions } from '../shared/useEmployeeOptions';
import { Shift } from '../../types/attendance';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Avatar } from '../../components/ui/Avatar';
import { Input } from '../../components/ui/Input';
import { Dialog } from '../../components/ui/Dialog';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { StateView } from '../../components/common/StateView';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import { formatClock, toTimeInputValue } from '../../utils/attendanceFormat';

interface ShiftForm {
  name: string;
  code: string;
  startTime: string;
  endTime: string;
  flexibleMinutes: string;
  breakDurationMinutes: string;
  /** Blank: no break is paid, so every recorded break minute is deducted. */
  paidBreakMinutes: string;
  description: string;
}

/** A blank shift form: nothing is pre-filled, every value is the user's. */
const blankShiftForm = (): ShiftForm => ({ name: '', code: '', startTime: '', endTime: '', flexibleMinutes: '', breakDurationMinutes: '', paidBreakMinutes: '', description: '' });

/** Whether the shift ends on the next calendar day. */
function crossesMidnight(start: string, end: string): boolean {
  const s = toTimeInputValue(start);
  const e = toTimeInputValue(end);
  return Boolean(s && e && e < s);
}

export const ShiftManagementView: React.FC = () => {
  const queryClient = useQueryClient();
  const { addToast } = useToast();
  const { hasPermission } = useAuth();
  const canManage = hasPermission(PERMISSIONS.ATTENDANCE_MANAGE);

  const [editing, setEditing] = useState<Shift | 'new' | null>(null);
  // Only what the user typed (or the shift being edited holds); blanks fill the rest.
  const [formInput, setForm] = useState<Partial<ShiftForm>>({});
  const form: ShiftForm = { ...blankShiftForm(), ...formInput };
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [assigningShift, setAssigningShift] = useState<Shift | null>(null);
  const [selectedEmployeeIds, setSelectedEmployeeIds] = useState<string[]>([]);
  const [rosterSearch, setRosterSearch] = useState('');
  const [deleting, setDeleting] = useState<Shift | null>(null);

  const { data: shifts = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: queryKeys.attendance.shifts(),
    queryFn: () => attendanceService.getShifts(),
  });

  const { data: employees = [] } = useEmployeeOptions();
  const employeeById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: queryKeys.attendance.all });

  const saveMutation = useMutation({
    meta: { suppressToast: true },
    mutationFn: async () => {
      const payload = {
        name: form.name.trim(),
        startTime: form.startTime,
        endTime: form.endTime,
        flexibleMinutes: Number(form.flexibleMinutes),
        breakDurationMinutes: Number(form.breakDurationMinutes),
        paidBreakMinutes: form.paidBreakMinutes.trim() === '' ? null : Number(form.paidBreakMinutes),
        description: form.description.trim(),
      };
      if (editing === 'new') return attendanceService.createShift({ ...payload, code: form.code.trim().toUpperCase() });
      return attendanceService.updateShift((editing as Shift).id, payload);
    },
    onSuccess: (shift) => {
      addToast(editing === 'new' ? `Shift "${shift.name}" created` : `Shift "${shift.name}" updated`, 'success');
      setEditing(null);
      invalidate();
    },
    onError: (err: Error & { fieldErrors?: Record<string, string> }) => {
      if (err.fieldErrors) setFormErrors(err.fieldErrors);
      addToast(err.message || 'The shift could not be saved', 'error');
    },
  });

  const rosterMutation = useMutation({
    meta: { suppressToast: true },
    mutationFn: ({ shiftId, employeeIds }: { shiftId: string; employeeIds: string[] }) =>
      attendanceService.setShiftRoster(shiftId, employeeIds),
    onSuccess: (shift) => {
      addToast(`${shift.assignedEmployeeIds.length} employee(s) now on "${shift.name}"`, 'success');
      setAssigningShift(null);
      invalidate();
    },
    onError: (err: Error) => addToast(err.message || 'The roster could not be saved', 'error'),
  });

  const deleteMutation = useMutation({
    meta: { suppressToast: true },
    mutationFn: (shift: Shift) => attendanceService.deleteShift(shift.id),
    onSuccess: (_, shift) => {
      addToast(`Shift "${shift.name}" deleted`, 'success');
      setDeleting(null);
      invalidate();
    },
    onError: (err: Error) => addToast(err.message || 'The shift could not be deleted', 'error'),
  });

  const openForm = (shift: Shift | 'new') => {
    setFormErrors({});
    setForm(shift === 'new'
      ? {}
      : {
        name: shift.name,
        code: shift.code,
        startTime: toTimeInputValue(shift.startTime),
        endTime: toTimeInputValue(shift.endTime),
        flexibleMinutes: String(shift.flexibleMinutes ?? ''),
        breakDurationMinutes: String(shift.breakDurationMinutes ?? ''),
        paidBreakMinutes: shift.paidBreakMinutes == null ? '' : String(shift.paidBreakMinutes),
        description: shift.description ?? '',
      });
    setEditing(shift);
  };

  const handleSave = () => {
    const next: Record<string, string> = {};
    if (form.name.trim().length < 2) next.name = 'Give the shift a name (at least 2 characters).';
    if (editing === 'new' && form.code.trim().length < 2) next.code = 'Give the shift a short code (at least 2 characters).';
    if (!form.startTime) next.startTime = 'Enter the start time.';
    if (!form.endTime) next.endTime = 'Enter the end time.';
    if (form.startTime && form.startTime === form.endTime) next.endTime = 'The end time must differ from the start time.';
    const grace = Number(form.flexibleMinutes);
    if (form.flexibleMinutes === '' || !Number.isInteger(grace) || grace < 0 || grace > 180) next.flexibleMinutes = 'Whole minutes from 0 to 180.';
    const brk = Number(form.breakDurationMinutes);
    if (form.breakDurationMinutes === '' || !Number.isInteger(brk) || brk < 0 || brk > 300) next.breakDurationMinutes = 'Whole minutes from 0 to 300.';
    const paid = Number(form.paidBreakMinutes);
    if (form.paidBreakMinutes.trim() !== '' && (!Number.isInteger(paid) || paid < 0 || paid > 300)) next.paidBreakMinutes = 'Whole minutes from 0 to 300, or leave blank for no paid break.';
    setFormErrors(next);
    if (Object.keys(next).length === 0) saveMutation.mutate();
  };

  const toggleEmployeeSelection = (empId: string) => {
    setSelectedEmployeeIds((prev) => (prev.includes(empId) ? prev.filter((id) => id !== empId) : [...prev, empId]));
  };

  const rosterCandidates = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    return q ? employees.filter((e) => e.name.toLowerCase().includes(q) || (e.employeeCode ?? '').toLowerCase().includes(q)) : employees;
  }, [employees, rosterSearch]);

  /** Which other shift a person is on, so moving them is visible before saving. */
  const otherShiftOf = (employeeId: string, currentShiftId: string) =>
    shifts.find((s) => s.id !== currentShiftId && s.assignedEmployeeIds.includes(employeeId));

  return (
    <div className="space-y-6">
      <div className="p-4 border rounded-xl bg-card flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-2xs">
        <div>
          <h3 className="font-extrabold text-foreground text-lg">Work Shifts & Rosters</h3>
          <p className="text-xs text-muted-foreground">
            Shift timings and grace periods decide lateness and hours. Anyone not on a shift follows the default hours in Settings › Attendance.
          </p>
        </div>
        {canManage && (
          <Button onClick={() => openForm('new')} className="gap-2 shrink-0">
            <Plus className="h-4 w-4" /> Create Shift
          </Button>
        )}
      </div>

      <StateView
        isLoading={isLoading}
        isError={isError}
        errorMessage={error instanceof Error ? error.message : undefined}
        isEmpty={shifts.length === 0}
        emptyTitle="No shifts yet"
        emptyMessage={canManage ? "Create a shift to give a team its own hours and grace period." : 'No shifts have been set up; everyone follows the default hours.'}
        onRetry={() => refetch()}
        skeletonType="cards"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {shifts.map((shift) => {
            const assignedCount = shift.assignedEmployeeIds.length;
            const assigned = shift.assignedEmployeeIds.map((id) => employeeById.get(id)).filter(Boolean);
            const night = crossesMidnight(shift.startTime, shift.endTime);
            return (
              <Card key={shift.id} className="hover:border-primary/40 transition-all shadow-2xs">
                <CardHeader className="p-4 border-b flex flex-row items-start justify-between gap-3 space-y-0">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="p-2.5 rounded-xl bg-muted/50 border" aria-hidden="true">
                      {night ? <Moon className="h-5 w-5 text-sky-500" /> : <Sun className="h-5 w-5 text-amber-500" />}
                    </div>
                    <div className="min-w-0">
                      <CardTitle className="text-base font-extrabold truncate">{shift.name}</CardTitle>
                      <div className="flex flex-wrap gap-1 mt-1">
                        <Badge variant="outline" className="font-mono">{shift.code}</Badge>
                        {night && <Badge variant="info">Overnight</Badge>}
                      </div>
                    </div>
                  </div>
                  {canManage && (
                    <div className="flex items-center gap-1 shrink-0">
                      <Button size="sm" variant="ghost" aria-label={`Edit ${shift.name}`} onClick={() => openForm(shift)}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button size="sm" variant="ghost" aria-label={`Delete ${shift.name}`} className="text-destructive" onClick={() => setDeleting(shift)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  )}
                </CardHeader>

                <CardContent className="p-4 space-y-4">
                  {shift.description && <p className="text-xs text-muted-foreground">{shift.description}</p>}

                  <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-3 bg-muted/30 rounded-lg text-center text-xs">
                    <div>
                      <dt className="text-[10px] uppercase font-bold text-muted-foreground">Timing</dt>
                      <dd className="font-extrabold text-foreground font-mono mt-1">{formatClock(shift.startTime)} – {formatClock(shift.endTime)}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] uppercase font-bold text-muted-foreground" title="Minutes after the start before an arrival counts as late">Grace</dt>
                      <dd className="font-extrabold text-amber-700 dark:text-amber-400 font-mono mt-1">{shift.flexibleMinutes ?? '—'} min</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] uppercase font-bold text-muted-foreground" title="The break on the roster. Worked hours deduct the break actually recorded, not this figure.">Scheduled break</dt>
                      <dd className="font-extrabold text-foreground font-mono mt-1">{shift.breakDurationMinutes ?? '—'} min</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] uppercase font-bold text-muted-foreground" title="Recorded break up to this many minutes counts as worked; anything beyond is deducted.">Paid break</dt>
                      <dd className="font-extrabold text-emerald-700 dark:text-emerald-400 font-mono mt-1" data-testid="shift-paid-break">
                        {shift.paidBreakMinutes == null ? 'None' : `${shift.paidBreakMinutes} min`}
                      </dd>
                    </div>
                  </dl>

                  <div className="flex items-center justify-between gap-2 pt-2">
                    <div className="flex items-center gap-1.5">
                      <Users className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                      <span className="text-xs font-bold text-foreground">{assignedCount} assigned</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="flex -space-x-2 overflow-hidden">
                        {assigned.slice(0, 5).map((emp) => (
                          <Avatar key={emp!.id} employeeId={emp!.id} hasPhoto={emp!.hasPhoto} name={emp!.name} size="sm" className="border-2 border-card" />
                        ))}
                        {assignedCount > 5 && (
                          <div className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-card bg-muted text-[10px] font-bold text-muted-foreground">
                            +{assignedCount - 5}
                          </div>
                        )}
                      </div>
                      {canManage && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setAssigningShift(shift);
                            setSelectedEmployeeIds(shift.assignedEmployeeIds);
                            setRosterSearch('');
                          }}
                          className="gap-1.5 text-xs"
                        >
                          <UserPlus className="h-3.5 w-3.5" /> Roster
                        </Button>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </StateView>

      {editing && (
        <Dialog
          isOpen={Boolean(editing)}
          onClose={() => setEditing(null)}
          title={editing === 'new' ? 'Create Shift' : `Edit ${editing.name}`}
          description="Times are IST. An end time earlier than the start makes an overnight shift."
          footer={
            <>
              <Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
              <Button onClick={handleSave} isLoading={saveMutation.isPending} disabled={saveMutation.isPending}>
                {editing === 'new' ? 'Create Shift' : 'Save Changes'}
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input label="Shift name" value={form.name} maxLength={80} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Night Support" error={formErrors.name} />
              <Input
                label="Shift code"
                value={form.code}
                maxLength={20}
                disabled={editing !== 'new'}
                helperText={editing !== 'new' ? 'The code cannot change once created.' : undefined}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                placeholder="e.g. SHF-NIGHT"
                className="font-mono uppercase"
                error={formErrors.code}
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Input label="Start time" type="time" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} error={formErrors.startTime} />
              <Input
                label="End time"
                type="time"
                value={form.endTime}
                onChange={(e) => setForm({ ...form, endTime: e.target.value })}
                error={formErrors.endTime}
                helperText={crossesMidnight(form.startTime, form.endTime) ? 'Ends the next day (overnight).' : undefined}
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Input label="Grace period (min)" type="number" min={0} max={180} step={1} value={form.flexibleMinutes} onChange={(e) => setForm({ ...form, flexibleMinutes: e.target.value })} error={formErrors.flexibleMinutes} />
              <Input label="Scheduled break (min)" type="number" min={0} max={300} step={1} value={form.breakDurationMinutes} onChange={(e) => setForm({ ...form, breakDurationMinutes: e.target.value })} error={formErrors.breakDurationMinutes} helperText="Shown on the roster; not deducted itself." />
            </div>
            <Input
              label="Paid break allowance (min)"
              type="number"
              min={0}
              max={300}
              step={1}
              value={form.paidBreakMinutes}
              onChange={(e) => setForm({ ...form, paidBreakMinutes: e.target.value })}
              error={formErrors.paidBreakMinutes}
              helperText={form.paidBreakMinutes.trim() === ''
                ? 'Blank: no break is paid, so all recorded break time is deducted from worked hours.'
                : `Recorded breaks up to ${form.paidBreakMinutes} min count as worked; time beyond is deducted.`}
            />
            <div className="space-y-1.5">
              <label htmlFor="shift-description" className="block text-xs font-semibold text-foreground/90 uppercase tracking-wider">Description (optional)</label>
              <textarea
                id="shift-description"
                value={form.description}
                maxLength={500}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                rows={2}
                className="w-full p-2.5 rounded-md border border-input bg-background text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
          </div>
        </Dialog>
      )}

      {assigningShift && (
        <Dialog
          isOpen={Boolean(assigningShift)}
          onClose={() => setAssigningShift(null)}
          title={`Roster for ${assigningShift.name}`}
          description="Ticked people work this shift. Anyone ticked who is on another shift moves here; anyone unticked goes back to the default hours."
          footer={
            <>
              <Button variant="ghost" onClick={() => setAssigningShift(null)}>Cancel</Button>
              <Button
                onClick={() => rosterMutation.mutate({ shiftId: assigningShift.id, employeeIds: selectedEmployeeIds })}
                isLoading={rosterMutation.isPending}
                disabled={rosterMutation.isPending}
              >
                Save Roster ({selectedEmployeeIds.length})
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <Input
              aria-label="Search employees"
              icon={<Search className="h-4 w-4" />}
              placeholder="Search name or code…"
              value={rosterSearch}
              onChange={(e) => setRosterSearch(e.target.value)}
            />
            <ul className="divide-y border rounded-lg overflow-y-auto max-h-80 bg-background">
              {rosterCandidates.map((emp) => {
                const isSelected = selectedEmployeeIds.includes(emp.id);
                const other = otherShiftOf(emp.id, assigningShift.id);
                return (
                  <li key={emp.id}>
                    <label className={`p-3 flex items-center justify-between gap-3 cursor-pointer transition-colors ${isSelected ? 'bg-primary/10' : 'hover:bg-muted/40'}`}>
                      <span className="flex items-center gap-3 min-w-0">
                        <Avatar employeeId={emp.id} hasPhoto={emp.hasPhoto} name={emp.name} size="sm" />
                        <span className="min-w-0">
                          <span className="block font-bold text-xs text-foreground truncate">{emp.name}</span>
                          <span className="block text-[11px] text-muted-foreground truncate">
                            {emp.department?.name ?? '—'} • {emp.employeeCode || '—'}
                            {other && <> • on {other.name}{isSelected ? ' (will move)' : ''}</>}
                          </span>
                        </span>
                      </span>
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-primary"
                        checked={isSelected}
                        onChange={() => toggleEmployeeSelection(emp.id)}
                      />
                    </label>
                  </li>
                );
              })}
              {rosterCandidates.length === 0 && <li className="p-3 text-xs text-muted-foreground">Nobody matches this search.</li>}
            </ul>
          </div>
        </Dialog>
      )}

      <ConfirmDialog
        isOpen={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={() => { if (deleting) deleteMutation.mutate(deleting); }}
        isLoading={deleteMutation.isPending}
        variant="danger"
        title="Delete shift?"
        description={deleting
          ? `"${deleting.name}" will be removed${deleting.assignedEmployeeIds.length ? ` and its ${deleting.assignedEmployeeIds.length} employee(s) will follow the default hours` : ''}. Past attendance keeps the shift name it was recorded with.`
          : ''}
        confirmText="Delete Shift"
      />
    </div>
  );
};
