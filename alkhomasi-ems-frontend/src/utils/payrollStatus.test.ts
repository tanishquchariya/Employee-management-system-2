import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { incrementLabel, nextPayrollStatuses } from './payrollStatus';

describe('nextPayrollStatuses', () => {
  it('matches the server transition map exactly', () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, '../../../alkhomasi-ems-backend/src/modules/payroll/payroll.service.js'), 'utf8');
    const block = /PAYROLL_STATUS_TRANSITIONS = Object\.freeze\(\{([\s\S]*?)\}\);/.exec(source)?.[1] ?? '';
    for (const status of ['Pending', 'Processing', 'On Hold', 'Paid'] as const) {
      const key = status.includes(' ') ? `'${status}'` : status;
      const row = new RegExp(`${key}: \\[([^\\]]*)\\]`).exec(block)?.[1] ?? '';
      const server = row.split(',').map((s) => s.trim().replace(/'/g, '')).filter(Boolean);
      expect(nextPayrollStatuses(status)).toEqual(server);
    }
  });

  it('offers nothing once a payslip is Paid', () => {
    expect(nextPayrollStatuses('Paid')).toEqual([]);
  });
});

describe('incrementLabel', () => {
  it('signs the change and colours a cut as a cut', () => {
    expect(incrementLabel(15)).toEqual({ text: '+15%', variant: 'success' });
    expect(incrementLabel(-5)).toEqual({ text: '-5%', variant: 'destructive' });
    expect(incrementLabel(0)).toEqual({ text: '0%', variant: 'secondary' });
    expect(incrementLabel(Number.NaN).text).toBe('—');
  });
});
