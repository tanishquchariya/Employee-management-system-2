import React from 'react';
import type { LeaveBalance } from '../../types/leave';

/** "Leave year 2026 (Jan–Dec)": leave years are calendar years. */
export const leaveYearLabel = (year: number) => `Leave year ${year} (Jan–Dec)`;

export type CarryTone = 'normal' | 'muted' | 'warning';

/**
 * How a balance's carry-in reads, from the server's `carryStatus`. A carry-in
 * that is not known says so ("not recorded", "not set up"); it is never shown
 * as 0.
 */
export function carrySummary(b: LeaveBalance): { text: string; tone: CarryTone; hint?: string } | null {
  const quota = b.quotaDays ?? b.totalDays;
  const limit = b.carryForwardLimitDays ?? 0;
  if (!(limit > 0) || b.carryStatus === 'none' || !b.carryStatus) return null;
  switch (b.carryStatus) {
    case 'recorded':
    case 'carried':
      return { text: `Quota ${quota} + carried in ${b.carriedInDays ?? 0}`, tone: 'normal' };
    case 'not-recorded':
      return {
        text: `Quota ${quota} · carried in: not recorded`,
        tone: 'warning',
        hint: `The days carried into ${b.carryForwardFromYear ?? 'the start year'} are not recorded yet, so only the quota counts. HR records them on Leave › Balances.`,
      };
    case 'not-configured':
      return {
        text: `Quota ${quota} · Carry-forward: not set up`,
        tone: 'warning',
        hint: 'No carry-forward is applied until HR sets the start year in Settings › Leave Rules.',
      };
    case 'joined':
      return { text: `Quota ${quota} · nothing carried in (no earlier year of service)`, tone: 'muted' };
    case 'before-start':
      return { text: `Quota ${quota} · carry-forward starts ${b.carryForwardFromYear}`, tone: 'muted' };
    default:
      return null;
  }
}

const toneClass: Record<CarryTone, string> = {
  normal: 'text-muted-foreground',
  muted: 'text-muted-foreground',
  warning: 'text-amber-700 dark:text-amber-400 font-semibold',
};

interface LeaveBalanceCardProps {
  balance: LeaveBalance;
  compact?: boolean;
  icon?: React.ReactNode;
}

/** One leave type's balance for a leave year. Pure: it renders what the server calculated. */
export const LeaveBalanceCard: React.FC<LeaveBalanceCardProps> = ({ balance: b, compact = false, icon }) => {
  const name = b.leaveTypeName || b.leaveType;
  const totalDaysSafe = Math.max(1, b.totalDays);
  const overdrawn = b.remainingDays < 0;
  // Unpaid with no quota (Loss of Pay): taken unpaid, nothing to run out of.
  const noBalance = b.isPaid === false && !(b.totalDays > 0);
  const carry = carrySummary(b);
  const limit = b.carryForwardLimitDays ?? 0;

  return (
    <div
      data-testid={`leave-balance-${b.leaveType}`}
      className={`rounded-xl border bg-card/80 hover:bg-card transition-all shadow-2xs ${compact ? 'p-3 space-y-2' : 'p-4 space-y-3'}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          {!compact && icon && <div className="p-2 rounded-lg bg-muted/60" aria-hidden="true">{icon}</div>}
          <div className="min-w-0">
            <h4 className="text-xs font-bold text-foreground truncate">{name}</h4>
            {carry ? (
              <p className={`text-[11px] ${toneClass[carry.tone]}`} title={carry.hint}>{carry.text}</p>
            ) : (
              <p className="text-[11px] text-muted-foreground">
                {b.quotaDays ?? b.totalDays} day quota{b.isPaid === false ? ' · unpaid' : ''}
              </p>
            )}
          </div>
        </div>
        <span className={`text-xl font-black ${overdrawn && !noBalance ? 'text-destructive' : 'text-foreground'}`} title={noBalance ? 'Days taken this year' : 'Days remaining'}>
          {noBalance ? b.usedDays : b.remainingDays}
        </span>
      </div>

      <div className="space-y-1">
        <div className="flex justify-between gap-2 text-[11px] font-semibold text-muted-foreground">
          <span>Used {b.usedDays}</span>
          {b.pendingDays > 0 && <span className="text-amber-700 dark:text-amber-400">Pending {b.pendingDays}</span>}
          <span>{noBalance ? 'No balance needed' : `Left ${b.remainingDays} of ${b.totalDays}`}</span>
        </div>
        <div
          className="h-2 w-full bg-muted rounded-full overflow-hidden flex"
          role="img"
          aria-label={`${name}: ${b.usedDays} used, ${b.pendingDays} pending, ${b.remainingDays} left of ${b.totalDays}`}
        >
          <div className="h-full bg-primary transition-all duration-500" style={{ width: `${Math.min(100, (b.usedDays / totalDaysSafe) * 100)}%` }} />
          <div className="h-full bg-amber-500 transition-all duration-500" style={{ width: `${Math.min(100, (b.pendingDays / totalDaysSafe) * 100)}%` }} />
        </div>
      </div>

      {carry?.hint && !compact && <p className="text-[10px] text-muted-foreground">{carry.hint}</p>}
      <div className={compact ? 'text-[10px] text-muted-foreground' : 'pt-2 border-t text-[11px] text-muted-foreground'}>
        {limit > 0 ? (
          <>
            <span title="The most unused days that may carry into the next leave year">Carry-forward limit: </span>
            <strong className="text-foreground">{limit} days</strong>
          </>
        ) : (
          <span>Does not carry forward</span>
        )}
      </div>
    </div>
  );
};
