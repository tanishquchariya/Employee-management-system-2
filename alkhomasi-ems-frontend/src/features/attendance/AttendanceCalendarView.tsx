import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  User,
} from 'lucide-react';

import { employeeService } from '../../services/employee.service';
import { attendanceService } from '../../services/attendance.service';
import { queryKeys } from '../../lib/queryKeys';
import type { AttendanceCalendarDay } from '../../types/attendance';
import { Card, CardContent } from '../../components/ui/Card';
import { Select } from '../../components/ui/Select';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Avatar } from '../../components/ui/Avatar';
import { StateView } from '../../components/common/StateView';
import { APP_LOCALE, dateKeyToLocalDate, todayKey } from '../../config/locale';
import { formatDate } from '../../lib/utils';
import { useEmployeeOptions } from '../shared/useEmployeeOptions';
import type { CorrectionTarget } from './CorrectionRequestDialog';
import { formatClock, formatHours } from '../../utils/attendanceFormat';

interface AttendanceCalendarViewProps {
  currentUserId: string;
  /** Whether the caller may read other people's calendars (the server still scopes). */
  canPickEmployee?: boolean;
  /** Offered on the caller's own past days. */
  onRequestCorrection?: (target: CorrectionTarget) => void;
}

/** Month key arithmetic on the numbers, so no browser time zone is involved. */
function shiftMonth(monthKey: string, delta: number): string {
  const [year, month] = monthKey.split('-').map(Number);
  const total = year * 12 + (month - 1) + delta;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

const STATUS_STYLES: Record<string, string> = {
  Present: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/30',
  Late: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30',
  'Half Day': 'bg-orange-500/15 text-orange-800 dark:text-orange-300 border-orange-500/30',
  Remote: 'bg-sky-500/15 text-sky-800 dark:text-sky-300 border-sky-500/30',
  'On Leave': 'bg-purple-500/15 text-purple-800 dark:text-purple-300 border-purple-500/30',
  Absent: 'bg-rose-500/15 text-rose-800 dark:text-rose-300 border-rose-500/30',
  Holiday: 'bg-indigo-500/10 text-indigo-800 dark:text-indigo-300 border-indigo-500/25',
  Weekend: 'bg-muted/40 text-muted-foreground border-transparent',
};

const SHORT_STATUS: Record<string, string> = {
  Present: 'P', Late: 'L', 'Half Day': 'HD', Remote: 'R', 'On Leave': 'LV', Absent: 'A', Holiday: 'H', Weekend: 'W', 'Not Logged': '', 'Not Employed': '—',
};

const LEGEND = ['Present', 'Late', 'Half Day', 'Remote', 'On Leave', 'Absent', 'Holiday'];

export const AttendanceCalendarView: React.FC<AttendanceCalendarViewProps> = ({
  currentUserId,
  canPickEmployee = false,
  onRequestCorrection,
}) => {
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>(currentUserId);
  const [selectedYearMonth, setSelectedYearMonth] = useState<string>(() => todayKey().slice(0, 7));
  const viewingOwn = selectedEmployeeId === currentUserId;

  // Only a caller who can read others gets the picker; for anyone else every choice would be refused.
  const { data: employees = [] } = useEmployeeOptions({}, { enabled: canPickEmployee });

  const { data: activeEmployee } = useQuery({
    queryKey: queryKeys.employees.detail(selectedEmployeeId),
    queryFn: () => employeeService.getEmployeeById(selectedEmployeeId),
    enabled: !!selectedEmployeeId,
  });

  const {
    data: calendarData,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: queryKeys.attendance.calendar(selectedEmployeeId, selectedYearMonth),
    queryFn: () => attendanceService.getAttendanceCalendar(selectedEmployeeId, selectedYearMonth),
  });

  const monthStart = dateKeyToLocalDate(`${selectedYearMonth}-01`) ?? new Date();
  const monthFormatted = monthStart.toLocaleDateString(APP_LOCALE, { month: 'long', year: 'numeric' });
  const today = todayKey();

  const stats = calendarData?.stats;
  const statCards = stats
    ? [
      { label: 'Present', value: stats.present, tone: 'text-emerald-700 dark:text-emerald-400' },
      { label: 'Late', value: stats.late, tone: 'text-amber-700 dark:text-amber-400' },
      { label: 'On Leave', value: stats.leave, tone: 'text-purple-700 dark:text-purple-400' },
      { label: 'Absent', value: stats.absent, tone: 'text-rose-700 dark:text-rose-400' },
      { label: 'Hours Worked', value: formatHours(stats.totalHours), tone: 'text-primary' },
    ]
    : [];

  const canCorrect = (day: AttendanceCalendarDay) =>
    Boolean(onRequestCorrection) && viewingOwn && day.date <= today
    && !['Weekend', 'Holiday', 'Not Employed', 'Not Logged'].includes(day.status);

  return (
    <div className="space-y-6">
      <div className="p-4 border rounded-xl bg-card flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-2xs">
        {canPickEmployee ? (
          <div className="flex flex-wrap items-center gap-3">
            <User className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <Select
              aria-label="Employee"
              className="w-full sm:w-64"
              value={selectedEmployeeId}
              onChange={(e) => setSelectedEmployeeId(e.target.value)}
              options={[
                ...(employees.some((e) => e.id === currentUserId) ? [] : [{ value: currentUserId, label: 'Me' }]),
                ...employees.map((emp) => ({
                  value: emp.id,
                  label: emp.employeeCode ? `${emp.name} (${emp.employeeCode})` : emp.name,
                })),
              ]}
            />
          </div>
        ) : (
          <p className="text-sm font-bold text-foreground">My attendance</p>
        )}

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setSelectedYearMonth((m) => shiftMonth(m, -1))} className="gap-1" aria-label="Previous month">
            <ChevronLeft className="h-4 w-4" /> <span className="hidden sm:inline">Prev</span>
          </Button>
          <div className="px-3 py-1.5 border rounded-lg bg-background font-black text-sm text-foreground flex items-center gap-2 min-w-[140px] justify-center" aria-live="polite">
            <CalendarIcon className="h-4 w-4 text-primary" aria-hidden="true" />
            {monthFormatted}
          </div>
          <Button variant="outline" size="sm" onClick={() => setSelectedYearMonth((m) => shiftMonth(m, 1))} className="gap-1" aria-label="Next month">
            <span className="hidden sm:inline">Next</span> <ChevronRight className="h-4 w-4" />
          </Button>
          {selectedYearMonth !== today.slice(0, 7) && (
            <Button variant="ghost" size="sm" onClick={() => setSelectedYearMonth(today.slice(0, 7))}>This month</Button>
          )}
        </div>
      </div>

      {calendarData && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {activeEmployee && (
            <Card className="col-span-2 sm:col-span-3 lg:col-span-1 bg-gradient-to-br from-card via-card to-primary/5">
              <CardContent className="p-3 flex items-center gap-3">
                <Avatar employeeId={activeEmployee.id} hasPhoto={activeEmployee.hasPhoto} name={activeEmployee.fullName} size="md" />
                <div className="min-w-0">
                  <p className="font-extrabold text-sm text-foreground truncate">{activeEmployee.fullName}</p>
                  <p className="text-[11px] text-muted-foreground truncate">{activeEmployee.departmentName || '—'}</p>
                </div>
              </CardContent>
            </Card>
          )}
          {statCards.map((card) => (
            <Card key={card.label}>
              <CardContent className="p-3">
                <p className="text-[11px] font-bold uppercase text-muted-foreground">{card.label}</p>
                <p className={`text-2xl font-black mt-1 ${card.tone}`}>{card.value}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 text-xs font-semibold px-1" aria-label="Status legend">
        {LEGEND.map((status) => (
          <span key={status} className={`px-2 py-1 rounded-md border ${STATUS_STYLES[status]}`}>{status}<span className="sm:hidden"> ({SHORT_STATUS[status]})</span></span>
        ))}
      </div>

      <StateView
        isLoading={isLoading}
        isError={isError}
        errorMessage={error instanceof Error ? error.message : undefined}
        isEmpty={!calendarData || calendarData.calendarDays.length === 0}
        emptyTitle="No attendance calendar"
        emptyMessage="There is no attendance information for this month."
        onRetry={() => refetch()}
        skeletonType="cards"
      >
        {calendarData && (
          <div className="border rounded-xl bg-card p-2 sm:p-4 shadow-2xs">
            <div className="grid grid-cols-7 gap-1 sm:gap-2 text-center text-[10px] sm:text-xs font-bold uppercase text-muted-foreground pb-2 border-b" aria-hidden="true">
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <div key={d}>{d}</div>)}
            </div>

            <ol className="grid grid-cols-7 gap-1 sm:gap-2 mt-3" aria-label={`Attendance for ${monthFormatted}`}>
              {Array.from({ length: monthStart.getDay() }).map((_, i) => (
                <li key={`offset-${i}`} aria-hidden="true" className="h-16 sm:h-24 rounded-lg bg-muted/10 border border-dashed border-border/40" />
              ))}

              {calendarData.calendarDays.map((day) => {
                const dayNum = Number(day.date.split('-')[2]);
                const style = STATUS_STYLES[day.status] ?? 'bg-muted/20 text-muted-foreground border-transparent';
                const label = day.status === 'Holiday' && day.holidayName ? day.holidayName : day.status;
                const detail = `${formatDate(day.date)}: ${label}${day.checkIn ? `, in ${formatClock(day.checkIn)}` : ''}${day.checkOut ? `, out ${formatClock(day.checkOut)}` : ''}${day.workHours > 0 ? `, ${formatHours(day.workHours)} h` : ''}`;
                const content = (
                  <>
                    <div className="flex items-center justify-between">
                      <span className={`font-extrabold text-xs sm:text-sm ${day.date === today ? 'rounded-full bg-primary text-primary-foreground px-1.5' : ''}`}>{dayNum}</span>
                      {day.lateMinutes ? <span className="hidden sm:inline text-[10px] font-semibold">+{day.lateMinutes}m</span> : null}
                    </div>
                    <div className="my-auto min-w-0">
                      <p className="text-[10px] sm:text-[11px] font-bold tracking-tight truncate"><span className="sm:hidden" aria-hidden="true">{SHORT_STATUS[day.status] ?? label}</span><span className="hidden sm:inline">{label}</span></p>
                      {day.checkIn && (
                        <p className="hidden sm:block text-[10px] font-mono opacity-90 mt-0.5 truncate">
                          {formatClock(day.checkIn)}{day.checkOut ? ` – ${formatClock(day.checkOut)}` : ''}
                        </p>
                      )}
                    </div>
                    {day.workHours > 0 && (
                      <div className="hidden sm:block text-[10px] font-bold text-right opacity-80">
                        {formatHours(day.workHours)} h{day.overtimeHours > 0 ? ` (+${formatHours(day.overtimeHours)} OT)` : ''}
                      </div>
                    )}
                  </>
                );
                const base = `h-16 sm:h-24 w-full rounded-lg p-1 sm:p-2 border flex flex-col justify-between text-left ${style}`;
                return (
                  <li key={day.date} title={detail}>
                    {canCorrect(day) ? (
                      <button
                        type="button"
                        className={`${base} hover:ring-2 hover:ring-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
                        aria-label={`${detail}. Request a correction`}
                        onClick={() => onRequestCorrection?.({ date: day.date, checkIn: day.checkIn, checkOut: day.checkOut })}
                      >
                        {content}
                      </button>
                    ) : (
                      <div className={base} aria-label={detail}>{content}</div>
                    )}
                  </li>
                );
              })}
            </ol>
            {onRequestCorrection && viewingOwn && (
              <p className="text-[11px] text-muted-foreground mt-3">
                Select one of your past days to request a correction. <Badge variant="outline" className="ml-1">IST</Badge>
              </p>
            )}
          </div>
        )}
      </StateView>
    </div>
  );
};
