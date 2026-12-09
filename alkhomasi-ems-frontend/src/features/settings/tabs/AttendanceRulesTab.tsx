import React, { useState } from 'react';
import { Clock, Calendar, Save } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { AttendanceRules } from '../../../types/settings';
import { useToast } from '../../../context/ToastContext';
import { formatDate } from '../../../lib/utils';
import { dateKeyToLocalDate, pickedDateToKey } from '../../../config/locale';
import { errorMessage } from '../../../lib/errorHandler';

interface AttendanceRulesTabProps {
  data: AttendanceRules;
  onSave: (data: AttendanceRules) => Promise<void>;
}

export const AttendanceRulesTab: React.FC<AttendanceRulesTabProps> = ({ data, onSave }) => {
  const { addToast } = useToast();
  const [form, setForm] = useState<AttendanceRules>(data);
  const [isSaving, setIsSaving] = useState(false);
  const [holidayName, setHolidayName] = useState('');
  const [holidayDate, setHolidayDate] = useState('');
  const [holidayError, setHolidayError] = useState<{ name?: string; date?: string }>({});

  /** Adds a holiday after checking it: a name, a real date, and not a date already listed. */
  const addHoliday = () => {
    const name = holidayName.trim();
    const date = holidayDate.trim();
    const next: { name?: string; date?: string } = {};
    if (!name) next.name = 'Name the holiday.';
    // A real calendar date: 2026-02-30 does not round-trip.
    const local = dateKeyToLocalDate(date);
    const valid = Boolean(local) && pickedDateToKey(local as Date) === date;
    if (!date) next.date = 'Choose the date.';
    else if (!valid) next.date = 'That date does not exist.';
    else if ((form.holidays || []).some((h) => h.date === date)) next.date = 'A holiday is already set on this date.';
    setHolidayError(next);
    if (next.name || next.date) return;
    setForm((p) => ({
      ...p,
      holidays: [...(p.holidays || []), { id: `hol-${Date.now()}`, name, date }]
        .sort((a, b) => a.date.localeCompare(b.date)),
    }));
    setHolidayName('');
    setHolidayDate('');
  };

  const daysOfWeek = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

  const handleWeekendToggle = (day: string) => {
    setForm((p) => {
      const exists = p.weekendDays.includes(day);
      return {
        ...p,
        weekendDays: exists ? p.weekendDays.filter((d) => d !== day) : [...p.weekendDays, day],
      };
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsSaving(true);
      await onSave(form);
      addToast({
        title: 'Attendance Rules Saved',
        message: 'Shift timing, grace periods, and overtime thresholds updated.',
        type: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Error',
        message: errorMessage(err, 'Failed to save attendance rules.'),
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
              <Clock className="h-4 w-4 text-primary" />
              Corporate Attendance & Shift Rules
            </CardTitle>
            <CardDescription>
              Define standard working hours, late arrival grace windows, overtime multipliers, and geofencing
            </CardDescription>
          </div>

          <Button type="submit" size="sm" disabled={isSaving} className="font-bold rounded-xl gap-1.5 cursor-pointer">
            <Save className="h-4 w-4" /> {isSaving ? 'Saving...' : 'Save Rules'}
          </Button>
        </CardHeader>

        <CardContent className="space-y-6 text-xs">
          {/* Shift Hours */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Input
              label="Standard Daily Work Hours"
              type="number"
              min={1}
              max={16}
              value={form.standardWorkHoursPerDay}
              onChange={(e) => setForm((p) => ({ ...p, standardWorkHoursPerDay: Number(e.target.value) }))}
            />
            <Input
              label="Default Shift Start Time"
              type="time"
              value={form.shiftStartTime}
              onChange={(e) => setForm((p) => ({ ...p, shiftStartTime: e.target.value }))}
            />
            <Input
              label="Default Shift End Time"
              type="time"
              value={form.shiftEndTime}
              onChange={(e) => setForm((p) => ({ ...p, shiftEndTime: e.target.value }))}
            />
            <Input
              label="Late Arrival Grace Period (Minutes)"
              type="number"
              min={0}
              max={60}
              value={form.gracePeriodMinutes}
              onChange={(e) => setForm((p) => ({ ...p, gracePeriodMinutes: Number(e.target.value) }))}
            />
            <Input
              label="Default Shift Break Window (Minutes)"
              type="number"
              min={0}
              max={180}
              value={form.defaultBreakDurationMinutes ?? ''}
              onChange={(e) => setForm((p) => ({ ...p, defaultBreakDurationMinutes: Number(e.target.value) }))}
            />
          </div>

          {/* Overtime & Cutoffs */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-border">
            <Input
              label="Half-Day Cutoff Threshold (Hours)"
              type="number"
              value={form.halfDayHoursThreshold}
              onChange={(e) => setForm((p) => ({ ...p, halfDayHoursThreshold: Number(e.target.value) }))}
            />
            <Input
              label="Daily Overtime Threshold (Hours)"
              type="number"
              value={form.overtimeThresholdHours}
              onChange={(e) => setForm((p) => ({ ...p, overtimeThresholdHours: Number(e.target.value) }))}
            />
            <div className="space-y-1.5" data-testid="attendance-overtime-rate-note">
              <span className="block text-xs font-semibold uppercase tracking-wider text-foreground/90">Overtime pay rate</span>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Set once, in Payroll Rules. Payroll pays approved overtime at that multiplier.
              </p>
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Worked hours deduct recorded break time beyond the shift's paid break allowance (set on each shift); a shift with no
            allowance deducts every recorded break minute. Half-day and overtime are judged on those net hours.
          </p>

          {/* Weekend Days Selection */}
          <div className="space-y-3 pt-4 border-t border-border">
            <h3 className="font-bold text-foreground uppercase tracking-wider text-[11px] flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5 text-primary" /> Non-Working Weekend Days
            </h3>
            <div className="flex flex-wrap gap-2">
              {daysOfWeek.map((day) => {
                const isSelected = form.weekendDays.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => handleWeekendToggle(day)}
                    aria-pressed={isSelected}
                    disabled={!isSelected && form.weekendDays.length >= 6}
                    title={!isSelected && form.weekendDays.length >= 6 ? 'At least one day must stay a working day' : undefined}
                    className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      isSelected
                        ? 'bg-rose-600 text-white shadow-xs'
                        : 'bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground'
                    }`}
                  >
                    {day} {isSelected ? '(Weekend)' : ''}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Company Holidays */}
          <div className="space-y-3 pt-4 border-t border-border">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-foreground uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-emerald-500" /> Company Paid Holidays
              </h3>

            </div>

            <p className="text-[11px] text-muted-foreground">
              Holidays are not working days: leave over them is not charged, nobody is absent on them, and the leave calendar shows them.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_12rem_auto] gap-3 items-start p-3 rounded-xl border bg-muted/20">
              <Input
                label="Holiday name"
                value={holidayName}
                maxLength={150}
                placeholder="e.g. Diwali"
                onChange={(e) => setHolidayName(e.target.value)}
                error={holidayError.name}
              />
              <Input
                label="Date"
                type="date"
                value={holidayDate}
                onChange={(e) => setHolidayDate(e.target.value)}
                error={holidayError.date}
              />
              <Button type="button" size="sm" variant="outline" onClick={addHoliday} className="sm:mt-6 gap-1">
                + Add Holiday
              </Button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {[...(form.holidays || [])]
                .sort((a, b) => a.date.localeCompare(b.date))
                .map((hol) => (
                <div key={hol.id} className="p-2.5 rounded-xl border bg-card flex items-center justify-between text-xs">
                  <div>
                    <p className="font-bold text-foreground">{hol.name}</p>
                    <p className="text-[10px] text-muted-foreground font-mono">{formatDate(hol.date)}</p>
                  </div>
                  <button aria-label={`Remove ${hol.name} (${formatDate(hol.date)})`}
                    type="button"
                    onClick={() =>
                      setForm((p) => ({
                        ...p,
                        holidays: (p.holidays || []).filter((h) => h.id !== hol.id),
                      }))
                    }
                    className="text-rose-500 hover:text-rose-700 dark:hover:text-rose-400 font-bold text-xs p-1"
                    title="Remove Holiday"
                  >
                    ×
                  </button>
                </div>
              ))}
              {(!form.holidays || form.holidays.length === 0) && (
                <p className="text-xs text-muted-foreground italic col-span-3">No holidays set. Add the year's public holidays above.</p>
              )}
            </div>
          </div>

          {/*
            The Auto Clock-Out and Geofencing / IP Subnet controls were removed
            here deliberately. Both persisted and displayed, and nothing read
            either one: an administrator enabling IP restriction believed
            clock-in was confined to the office network while every request was
            accepted from anywhere. A security control that does nothing is
            worse than an absent one, because it displaces the control someone
            would otherwise put in place.

            Auto clock-out needs a scheduled runner and geofencing needs a
            client location-capture path; neither exists. They belong here again
            when they are implemented, not before.
          */}
        </CardContent>
      </Card>
    </form>
  );
};
