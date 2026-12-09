import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge } from '../../../components/ui/Badge';
import { Skeleton } from '../../../components/ui/Skeleton';
import { attendanceRepository } from '../../../repositories/attendance.repository';
import { queryKeys } from '../../../lib/queryKeys';
import { todayKey, shiftDateKey } from '../../../config/locale';
import { formatDate } from '../../../lib/utils';
import type { AttendanceRecord } from '../../../types/attendance';

const WINDOW_DAYS = 30;

/** Counts over the loaded window; every figure comes from a stored record. */
export function summariseAttendance(records: Pick<AttendanceRecord, 'status' | 'overtimeHours'>[]) {
  const count = (...statuses: string[]) => records.filter((r) => statuses.includes(r.status)).length;
  return {
    present: count('Present', 'Late', 'Remote', 'Half Day'),
    late: count('Late'),
    onLeave: count('On Leave'),
    overtimeHours: Math.round(records.reduce((sum, r) => sum + (r.overtimeHours || 0), 0) * 10) / 10,
  };
}

/**
 * The last 30 days of one employee's attendance, as the API scopes it to the
 * viewer. Replaces four permanent "—" tiles and an always-empty table.
 */
export const EmployeeAttendancePanel: React.FC<{ employeeId: string }> = ({ employeeId }) => {
  const to = todayKey();
  const from = shiftDateKey(to, -(WINDOW_DAYS - 1));
  const { data: records = [], isLoading, isError } = useQuery({
    queryKey: queryKeys.attendance.records({ employeeId, from, to }),
    queryFn: () => attendanceRepository.findAllRecords({ employeeId, from, to, sortBy: 'date', sortOrder: 'desc' }),
  });

  if (isLoading) return <Skeleton className="h-40 rounded-xl" aria-busy="true" />;
  if (isError) {
    return <p className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-xs text-destructive">Attendance could not be loaded for this employee.</p>;
  }

  const summary = summariseAttendance(records);
  const tiles = [
    { label: 'Days present', value: summary.present, tone: 'text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/20' },
    { label: 'Late arrivals', value: summary.late, tone: 'text-amber-700 dark:text-amber-400 bg-amber-500/10 border-amber-500/20' },
    { label: 'Days on leave', value: summary.onLeave, tone: 'text-blue-700 dark:text-blue-400 bg-blue-500/10 border-blue-500/20' },
    { label: 'Overtime (h)', value: summary.overtimeHours, tone: 'text-purple-700 dark:text-purple-400 bg-purple-500/10 border-purple-500/20' },
  ];

  return (
    <div className="space-y-4">
      <p className="text-[11px] text-muted-foreground">Last {WINDOW_DAYS} days ({formatDate(from)} – {formatDate(to)})</p>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
        {tiles.map((t) => (
          <div key={t.label} className={`p-2.5 rounded-xl border ${t.tone}`}>
            <span className="block text-[10px] font-bold">{t.label}</span>
            <span className="font-extrabold text-foreground text-base">{t.value}</span>
          </div>
        ))}
      </div>

      {records.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-xs text-muted-foreground">No attendance recorded in this period.</p>
      ) : (
        <div className="border rounded-xl overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-muted/50 border-b font-bold text-muted-foreground">
              <tr>
                <th scope="col" className="p-2.5">Date</th>
                <th scope="col" className="p-2.5">Clock in</th>
                <th scope="col" className="p-2.5">Clock out</th>
                <th scope="col" className="p-2.5">Status</th>
                <th scope="col" className="p-2.5 text-right">Hours</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {records.slice(0, 10).map((log) => (
                <tr key={log.id} className="hover:bg-muted/30">
                  <td className="p-2.5 font-mono font-bold text-foreground whitespace-nowrap">{formatDate(log.date)}</td>
                  <td className="p-2.5 font-mono">{log.checkIn || '—'}</td>
                  <td className="p-2.5 font-mono">{log.checkOut || '—'}</td>
                  <td className="p-2.5">
                    <Badge variant={log.status === 'Present' ? 'default' : 'secondary'} className="text-[10px]">{log.status}</Badge>
                  </td>
                  <td className="p-2.5 font-mono font-bold text-right">{log.workHours ? log.workHours.toFixed(1) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
