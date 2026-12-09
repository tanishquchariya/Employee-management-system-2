import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Calendar,
  HeartPulse,
  Coffee,
  Sparkles,
  Baby,
  Briefcase,
} from 'lucide-react';

import { leaveService } from '../../services/leave.service';
import { queryKeys } from '../../lib/queryKeys';
import { StateView } from '../../components/common/StateView';
import { Select } from '../../components/ui/Select';
import { todayKey } from '../../config/locale';
import { LeaveBalanceCard, leaveYearLabel } from './leaveCarry';

interface LeaveBalanceCardsProps {
  employeeId?: string;
  /** Smaller cards for the top of the requests list. */
  compact?: boolean;
  /** Offer the previous and next calendar year. */
  showYearPicker?: boolean;
}

const getLeaveIcon = (name: string) => {
  const t = name.toLowerCase();
  if (t.includes('earned') || t.includes('annual') || t.includes('privilege')) return <Calendar className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />;
  if (t.includes('sick') || t.includes('medical')) return <HeartPulse className="h-5 w-5 text-rose-600 dark:text-rose-400" />;
  if (t.includes('casual') || t.includes('personal')) return <Coffee className="h-5 w-5 text-amber-600 dark:text-amber-400" />;
  if (t.includes('comp') || t.includes('special')) return <Sparkles className="h-5 w-5 text-purple-600 dark:text-purple-400" />;
  if (t.includes('maternity') || t.includes('paternity') || t.includes('parental')) return <Baby className="h-5 w-5 text-sky-600 dark:text-sky-400" />;
  return <Briefcase className="h-5 w-5 text-muted-foreground" />;
};

/**
 * Leave balances, as the server calculates them for a calendar leave year
 * (January–December): quota + days carried in − approved − pending. A carry-in
 * the server does not know is shown as not recorded / not set up, never as 0.
 */
export const LeaveBalanceCards: React.FC<LeaveBalanceCardsProps> = ({ employeeId, compact = false, showYearPicker = false }) => {
  const thisYear = Number(todayKey().slice(0, 4));
  const [year, setYear] = useState<number>(thisYear);

  const {
    data: balances = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: [...queryKeys.leave.balances(employeeId), year],
    queryFn: () => leaveService.getLeaveBalances(employeeId, year),
  });

  return (
    <div className="space-y-3">
      {showYearPicker && (
        <div className="flex items-center gap-2">
          <label htmlFor="balance-year" className="text-xs font-bold text-foreground">Leave year</label>
          <Select
            id="balance-year"
            className="w-36"
            value={String(year)}
            onChange={(e) => setYear(Number(e.target.value))}
            options={[thisYear - 1, thisYear, thisYear + 1].map((y) => ({ value: String(y), label: `${y} (Jan–Dec)` }))}
          />
          <span className="text-[11px] text-muted-foreground">Leave years run January–December; a request across 31 December is charged to each year.</span>
        </div>
      )}
      <p className="text-[11px] font-semibold text-muted-foreground" data-testid="leave-year-label">{leaveYearLabel(year)}</p>
      <StateView
        isLoading={isLoading}
        isError={isError}
        errorMessage={error instanceof Error ? error.message : undefined}
        isEmpty={!isLoading && balances.length === 0}
        emptyTitle="No leave types configured"
        emptyMessage="Leave types and quotas are set in Settings › Leave Rules."
        onRetry={() => refetch()}
      >
        <div className={`grid gap-4 ${compact ? 'grid-cols-2 lg:grid-cols-4' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'}`}>
          {balances.map((b) => (
            <LeaveBalanceCard key={b.leaveType} balance={b} compact={compact} icon={getLeaveIcon(b.leaveTypeName || b.leaveType)} />
          ))}
        </div>
      </StateView>
    </div>
  );
};
