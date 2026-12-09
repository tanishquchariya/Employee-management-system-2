import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { useErrorModeVersion } from '../../../components/hooks/useErrorModeVersion';
import { payrollService } from '../../../services/payroll.service';
import { queryKeys } from '../../../lib/queryKeys';
import { Badge } from '../../../components/ui/Badge';
import { Avatar } from '../../../components/ui/Avatar';
import { formatCurrency, formatDate } from '../../../lib/utils';
import { DataLoadError } from '../../../components/common/StateView';
import { Input } from '../../../components/ui/Input';
import { incrementLabel } from '../../../utils/payrollStatus';


interface SalaryHistoryTabProps {
  canViewGlobalPayroll: boolean;
}

export const SalaryHistoryTab: React.FC<SalaryHistoryTabProps> = ({ canViewGlobalPayroll }) => {
  const listenErrorToggle = useErrorModeVersion();

  const [search, setSearch] = useState('');
  const { data: salaryHistory = [], isError, isLoading, refetch } = useQuery({
    queryKey: queryKeys.payroll.records({ type: 'history', listenErrorToggle }),
    queryFn: () => payrollService.getSalaryHistory(),
    // Requires payroll.view.
    enabled: canViewGlobalPayroll,
  });

  const term = search.trim().toLowerCase();
  const shown = term
    ? salaryHistory.filter((h) => [h.employeeName, h.departmentName, h.reason].some((v) => (v ?? '').toLowerCase().includes(term)))
    : salaryHistory;

  return (
    <div className="space-y-4">
      <div className="p-4 border rounded-xl bg-card text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="font-bold text-sm text-foreground">Compensation Revision & Appraisal History</h3>
          <p className="text-muted-foreground text-[11px]">
            Every annual CTC change, newest first, with its reason and who made it.
          </p>
        </div>
        <div className="w-full sm:w-64">
          <Input aria-label="Search salary history" placeholder="Search name, department or reason…" value={search}
            onChange={(e) => setSearch(e.target.value)} className="h-9 text-xs" />
        </div>
      </div>

      <DataLoadError show={isError} what="Salary history" onRetry={() => { void refetch(); }} />
      <div className="border rounded-xl bg-card overflow-x-auto shadow-2xs">
        <table className="w-full text-left text-xs">
          <thead className="bg-muted/50 border-b text-muted-foreground uppercase font-bold tracking-wider">
            <tr>
              <th className="p-3.5">Employee</th>
              <th className="p-3.5">Effective Date</th>
              <th className="p-3.5">Previous CTC</th>
              <th className="p-3.5">New CTC</th>
              <th className="p-3.5">Increment %</th>
              <th className="p-3.5">Reason</th>
              <th className="p-3.5">Approved By</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {isLoading && (
              <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">Loading salary history…</td></tr>
            )}
            {!isLoading && !isError && shown.length === 0 && (
              <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">
                {search.trim() ? 'No revisions match your search.' : 'No CTC revisions have been recorded yet. A revision appears here when a salary structure\'s annual CTC changes.'}
              </td></tr>
            )}
            {shown.map((hist) => (
              <tr key={hist.id} className="hover:bg-muted/40 transition-colors">
                <td className="p-3.5">
                  <div className="flex items-center gap-2.5">
                    <Avatar employeeId={hist.employeeId} hasPhoto={hist.hasPhoto} name={hist.employeeName} size="sm" />
                    <div>
                      <p className="font-bold text-foreground">{hist.employeeName}</p>
                      <p className="text-[10px] text-muted-foreground">{hist.departmentName}</p>
                    </div>
                  </div>
                </td>
                <td className="p-3.5 font-mono text-muted-foreground">{formatDate(hist.effectiveDate)}</td>
                <td className="p-3.5 font-mono text-muted-foreground">{formatCurrency(hist.previousCTC)}</td>
                <td className="p-3.5 font-mono font-bold text-foreground">{formatCurrency(hist.newCTC)}</td>
                <td className="p-3.5">
                  <Badge variant={incrementLabel(hist.incrementPercentage).variant}>{incrementLabel(hist.incrementPercentage).text}</Badge>
                </td>
                <td className="p-3.5 font-semibold text-foreground">{hist.reason}</td>
                <td className="p-3.5 text-muted-foreground">{hist.approvedBy || 'Not recorded'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
