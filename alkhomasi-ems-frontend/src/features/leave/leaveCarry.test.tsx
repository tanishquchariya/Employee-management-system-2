import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LeaveBalanceCard, carrySummary, leaveYearLabel } from './leaveCarry';
import { openingDaysProblem, parseOpeningCsv } from './OpeningBalanceDialog';
import type { LeaveBalance } from '../../types/leave';

const el = (over: Partial<LeaveBalance>): LeaveBalance => ({
  leaveType: 'EL', leaveTypeName: 'Earned / Privilege Leave', isPaid: true,
  leaveYear: 2026, quotaDays: 18, carriedInDays: 6, carryStatus: 'carried', carryForwardLimitDays: 30, carryForwardFromYear: 2025,
  totalDays: 24, usedDays: 2, pendingDays: 1, remainingDays: 21, ...over,
});
const html = (b: LeaveBalance) => renderToStaticMarkup(<LeaveBalanceCard balance={b} />);

describe('leave balance card: carry-forward states', () => {
  it('shows the quota plus the days carried in, and the limit', () => {
    const out = html(el({}));
    expect(out).toContain('Quota 18 + carried in 6');
    expect(out).toContain('Left 21 of 24');
    expect(out).toContain('30 days');
  });

  it('shows a recorded opening balance of 0 as 0 carried in', () => {
    expect(html(el({ carryStatus: 'recorded', carriedInDays: 0, totalDays: 18, remainingDays: 15 }))).toContain('Quota 18 + carried in 0');
  });

  it('says "not recorded" (never 0) when the opening balance is missing', () => {
    const out = html(el({ carryStatus: 'not-recorded', carriedInDays: null, totalDays: 18, remainingDays: 15 }));
    expect(out).toContain('carried in: not recorded');
    expect(out).not.toContain('carried in 0');
    expect(out).toMatch(/HR records them on Leave › Balances/);
  });

  it('says carry-forward is not set up, with the hint for HR', () => {
    const out = html(el({ carryStatus: 'not-configured', carriedInDays: null, carryForwardFromYear: null, totalDays: 18 }));
    expect(out).toContain('Carry-forward: not set up');
    expect(out).toContain('Settings › Leave Rules');
  });

  it('a type that does not carry forward shows its quota and says so', () => {
    const out = html(el({ leaveType: 'CL', leaveTypeName: 'Casual Leave', quotaDays: 12, carriedInDays: 0, carryStatus: 'none', carryForwardLimitDays: 0, totalDays: 12 }));
    expect(out).toContain('12 day quota');
    expect(out).toContain('Does not carry forward');
    expect(carrySummary(el({ carryStatus: 'none', carryForwardLimitDays: 0 }))).toBeNull();
  });

  it('a joiner and a year before the start year carry nothing, said plainly', () => {
    expect(carrySummary(el({ carryStatus: 'joined', carriedInDays: 0 }))?.text).toMatch(/nothing carried in/);
    expect(carrySummary(el({ carryStatus: 'before-start', carriedInDays: 0 }))?.text).toMatch(/carry-forward starts 2025/);
  });

  it('labels the calendar leave year', () => {
    expect(leaveYearLabel(2026)).toBe('Leave year 2026 (Jan–Dec)');
  });
});

describe('opening balance input', () => {
  it('accepts 0 to the limit in half days', () => {
    expect(openingDaysProblem('6', 30)).toBeNull();
    expect(openingDaysProblem('0', 30)).toBeNull();
    expect(openingDaysProblem('2.5', 30)).toBeNull();
    expect(openingDaysProblem('31', 30)).toMatch(/0 to 30/);
    expect(openingDaysProblem('-1', 30)).toMatch(/0 to 30/);
    expect(openingDaysProblem('2.3', 30)).toMatch(/half days/);
    expect(openingDaysProblem('', 30)).toMatch(/Enter/);
  });

  it('parses pasted CSV with an optional header and quoted notes', () => {
    const rows = parseOpeningCsv('employeeCode,leaveType,days,note\nAK-0007,EL,6,"From register, 2025"\n\nAK-0008,EL,0');
    expect(rows).toEqual([
      { employeeCode: 'AK-0007', leaveType: 'EL', days: '6', note: 'From register, 2025' },
      { employeeCode: 'AK-0008', leaveType: 'EL', days: '0', note: '' },
    ]);
  });
});
