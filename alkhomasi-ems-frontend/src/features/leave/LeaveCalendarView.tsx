import React, { useState } from 'react';
import { departmentService } from '../../services/department.service';
import { useQuery } from '@tanstack/react-query';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Gift,
} from 'lucide-react';

import { leaveService } from '../../services/leave.service';
import { queryKeys } from '../../lib/queryKeys';
import { Select } from '../../components/ui/Select';
import { Avatar } from '../../components/ui/Avatar';
import { StateView } from '../../components/common/StateView';
import { APP_LOCALE, todayKey } from '../../config/locale';
import { settingsService } from '../../services/settings.service';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import { formatDate } from '../../lib/utils';

export const LeaveCalendarView: React.FC = () => {
  /*
   * This opened on a hardcoded August 2026 (`new Date(2026, 7, 1)`), so the
   * calendar showed a fixed month regardless of the date — a September
   * session opened it and it requested `GET /leave/calendar?month=2026-08`.
   * It opens on the current month now; the chevrons still move from there.
   */
  // Today in IST, not the browser's zone.
  const today = todayKey();
  const [currentDate, setCurrentDate] = useState(() => new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, 1));
  const { hasPermission } = useAuth();
  const canFilterDepartments = hasPermission(PERMISSIONS.LEAVE_APPROVE);
  const { data: settings } = useQuery({
    queryKey: queryKeys.settings.system(),
    queryFn: () => settingsService.getSettings(),
  });
  const weekendDays = (settings?.attendanceRules?.weekendDays || ['Saturday', 'Sunday']).map((d) => d.toLowerCase());
  const leaveTypes = settings?.leaveRules?.leaveTypes || [];
  const [departmentFilter, setDepartmentFilter] = useState('All');

  // Real departments, so the filter cannot offer one that does not exist.
  const { data: departmentOptions = [] } = useQuery({
    queryKey: queryKeys.departments.list(),
    queryFn: async () => {
      const departments = await departmentService.getDepartments();
      return departments.map((d) => ({ value: d.name, label: d.name }));
    },
    staleTime: 5 * 60_000,
    enabled: canFilterDepartments,
  });

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth(); // 0-indexed
  const yearMonth = `${year}-${String(month + 1).padStart(2, '0')}`;

  const {
    data: calendarEvents = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: queryKeys.leave.calendar(`${yearMonth}_${departmentFilter}`),
    queryFn: () => leaveService.getLeaveCalendarEvents(yearMonth, departmentFilter),
  });

  const prevMonth = () => {
    setCurrentDate(new Date(year, month - 1, 1));
  };

  const nextMonth = () => {
    setCurrentDate(new Date(year, month + 1, 1));
  };

  const monthName = currentDate.toLocaleString(APP_LOCALE, { month: 'long', year: 'numeric' });

  // Generate Days Grid for Month
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDayOfWeek = new Date(year, month, 1).getDay(); // 0 = Sun

  const daysArray = [];
  for (let i = 0; i < firstDayOfWeek; i++) {
    daysArray.push(null);
  }
  for (let d = 1; d <= daysInMonth; d++) {
    daysArray.push(d);
  }

  const getEventsForDay = (day: number) => {
    const dayStr = `${yearMonth}-${String(day).padStart(2, '0')}`;
    return calendarEvents.filter((ev) => {
      if (ev.startDate <= dayStr && ev.endDate >= dayStr) {
        return true;
      }
      return false;
    });
  };

  /*
   * Own events carry their type colour from the server; colleagues' events
   * are one neutral tone, since colouring by type would disclose the type the
   * server withheld.
   */
  const eventStyle = (ev: { isPublicHoliday?: boolean; isRedacted?: boolean; color?: string }) => {
    if (ev.isPublicHoliday) return { className: 'bg-indigo-500/10 text-indigo-800 dark:text-indigo-300 border-indigo-500/30' };
    if (ev.isRedacted || !ev.color) return { className: 'bg-slate-500/10 text-slate-800 dark:text-slate-300 border-slate-500/30' };
    return { className: 'bg-primary/10 text-foreground border-primary/30' };
  };

  /** A leave type's colour as configured: a utility class (bg-emerald-500) or a hex value. */
  const swatch = (color?: string) => (
    color?.startsWith('#')
      ? <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: color }} aria-hidden="true" />
      : <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${color || 'bg-slate-500'}`} aria-hidden="true" />
  );

  return (
    <div className="space-y-4">
      {/* Calendar Header Controls */}
      <div className="p-4 border rounded-xl bg-card flex flex-col sm:flex-row items-center justify-between gap-4 shadow-2xs">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-lg bg-primary/10 text-primary">
            <CalendarIcon className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-black text-foreground">{monthName}</h2>
            <p className="text-[11px] text-muted-foreground">Team Out-of-Office & Public Holiday Calendar</p>
          </div>
        </div>

        <div className="flex items-center gap-3 w-full sm:w-auto justify-between sm:justify-end">
          {canFilterDepartments && (
            <Select
              aria-label="Department"
              value={departmentFilter}
              onChange={(e) => setDepartmentFilter(e.target.value)}
              className="w-48 text-xs"
              options={[{ value: 'All', label: 'All Departments' }, ...departmentOptions]}
            />
          )}

          <div className="flex items-center gap-1">
            <button aria-label="Previous Month"
              onClick={prevMonth}
              className="p-1.5 rounded-lg border hover:bg-muted text-foreground transition-colors"
              title="Previous Month"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              onClick={() => setCurrentDate(new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, 1))}
              className="px-2.5 py-1 text-xs border rounded-lg hover:bg-muted font-bold"
            >
              Today
            </button>
            <button aria-label="Next Month"
              onClick={nextMonth}
              className="p-1.5 rounded-lg border hover:bg-muted text-foreground transition-colors"
              title="Next Month"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Legend Bar */}
      <div className="flex flex-wrap items-center gap-4 text-[11px] px-1 text-muted-foreground">
        <span className="font-bold uppercase tracking-wider text-foreground">Legend:</span>
        {leaveTypes.map((lt) => (
          <div key={lt.code} className="flex items-center gap-1.5">
            {swatch(lt.color)}
            <span>{lt.name} (yours)</span>
          </div>
        ))}
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-slate-500" aria-hidden="true"></span>
          <span>Colleague away</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-indigo-500" aria-hidden="true"></span>
          <span>Public holiday</span>
        </div>
      </div>

      {/* Calendar Grid StateView */}
      <StateView
        isLoading={isLoading}
        isError={isError}
        errorMessage={error instanceof Error ? error.message : undefined}
        onRetry={() => refetch()}
      >
        <div className="border rounded-xl bg-card overflow-hidden shadow-2xs">
          {/* Weekday Headers */}
          <div className="grid grid-cols-7 border-b bg-muted/60 text-center text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            <div className="py-2.5">Sun</div>
            <div className="py-2.5">Mon</div>
            <div className="py-2.5">Tue</div>
            <div className="py-2.5">Wed</div>
            <div className="py-2.5">Thu</div>
            <div className="py-2.5">Fri</div>
            <div className="py-2.5">Sat</div>
          </div>

          {/* Days Grid */}
          <div className="grid grid-cols-7 divide-x divide-y divide-border bg-card">
            {daysArray.map((day, idx) => {
              if (day === null) {
                return <div key={`empty-${idx}`} className="min-h-[100px] bg-muted/20" />;
              }

              const dateObj = new Date(year, month, day);
              const dayKey = `${yearMonth}-${String(day).padStart(2, '0')}`;
              const isWeekend = weekendDays.includes(
                ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][dateObj.getDay()]
              );
              /*
               * `day === 4 && month === 7 && year === 2026` — the "today"
               * ring was pinned to 4 August 2026, so it highlighted that
               * square on any real date and never highlighted the real one.
               */
              const isToday = dayKey === today;
              const dayEvents = getEventsForDay(day);

              return (
                <div
                  key={`day-${day}`}
                  className={`min-h-[105px] p-2 flex flex-col justify-between transition-colors ${
                    isWeekend ? 'bg-muted/30' : 'hover:bg-muted/10'
                  } ${isToday ? 'bg-primary/5 border-2 border-primary/40' : ''}`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span
                      className={`text-xs font-bold ${
                        isToday
                          ? 'h-5 w-5 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-[11px]'
                          : isWeekend
                          ? 'text-muted-foreground'
                          : 'text-foreground'
                      }`}
                    >
                      {day}
                    </span>
                    {isWeekend && (
                      <span className="text-[9px] text-muted-foreground uppercase">Weekend</span>
                    )}
                  </div>

                  {/* Day Events Stack */}
                  <div className="space-y-1 flex-1 overflow-y-auto max-h-[80px] pr-0.5">
                    {dayEvents.map((ev) => (
                      <div
                        key={ev.id}
                        className={`p-1 rounded text-[10px] border truncate flex items-center gap-1.5 ${eventStyle(ev).className}`}
                        title={
                          ev.isPublicHoliday
                            ? ev.holidayName
                            : ev.isRedacted
                              // Name and dates only — rendering the type here
                              // would print "undefined" and, if present, would
                              // defeat the redaction.
                              ? `${ev.employeeName} — on leave (${formatDate(ev.startDate)} to ${formatDate(ev.endDate)})`
                              : `${ev.employeeName} — ${ev.leaveTypeName ?? ev.leaveType} (${formatDate(ev.startDate)} to ${formatDate(ev.endDate)}${ev.status && ev.status !== 'Fully Approved' ? `, ${ev.status.toLowerCase()}` : ''})`
                        }
                      >
                        {ev.isPublicHoliday ? (
                          <Gift className="h-3 w-3 shrink-0" />
                        ) : (
                          <>
                            {!ev.isRedacted && ev.color && swatch(ev.color)}
                            <Avatar employeeId={ev.employeeId} hasPhoto={ev.hasPhoto} name={ev.employeeName || ''} size="xs" />
                          </>
                        )}
                        <span className="truncate font-semibold">
                          {ev.isPublicHoliday ? ev.holidayName : ev.employeeName}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </StateView>
    </div>
  );
};
