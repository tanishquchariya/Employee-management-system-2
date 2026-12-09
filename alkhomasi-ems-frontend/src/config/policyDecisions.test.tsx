import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_ROLE_PERMISSIONS, PERMISSIONS, canAccessRoute } from './permissions';
import { getDynamicNavigation } from './navigation';
import { INITIAL_SETTINGS as DEFAULT_SETTINGS } from './settingsDefaults';
import { backDatedBadge, backDatedText, yearSplitText } from '../features/leave/leaveStatus';
import { calculateWorkHours } from '../utils/attendanceEngine';

const dm = DEFAULT_ROLE_PERMISSIONS['Department Manager'];
const navPaths = (role: string, granted: string[]) =>
  getDynamicNavigation(role, granted)[0].items.flatMap((item) => [item.path, ...(item.children ?? []).map((c) => c.path)]).filter(Boolean);

describe('Department Manager appraisals: own department only', () => {
  it('holds department-scoped performance, not the global view', () => {
    expect(dm).not.toContain(PERMISSIONS.PERFORMANCE_VIEW);
    expect(dm).toContain(PERMISSIONS.PERFORMANCE_MANAGE_DEPT);
  });

  it('still opens the performance and appraisal pages', () => {
    for (const path of ['/performance', '/appraisals/cycles', '/appraisals/reviews', '/appraisals/reports']) {
      expect(canAccessRoute('Department Manager', path, undefined, dm)).toBe(true);
    }
    const paths = navPaths('Department Manager', dm);
    expect(paths).toEqual(expect.arrayContaining(['/performance', '/appraisals/cycles', '/appraisals/reviews', '/appraisals/reports']));
  });

  it('keeps the appraisal pages away from an Employee', () => {
    const employee = DEFAULT_ROLE_PERMISSIONS.Employee;
    expect(canAccessRoute('Employee', '/appraisals/reviews', undefined, employee)).toBe(false);
    expect(navPaths('Employee', employee)).not.toContain('/appraisals/reviews');
  });
});

describe('Leave: year split and back-dated flag', () => {
  it('describes a split only when a request spans two leave years', () => {
    expect(yearSplitText([{ year: 2026, days: 3 }, { year: 2027, days: 2 }])).toBe('3 days in 2026, 2 days in 2027');
    expect(yearSplitText([{ year: 2026, days: 1 }])).toBeNull();
    expect(yearSplitText(undefined)).toBeNull();
  });

  it('flags a back-dated request with the rule it skipped', () => {
    const html = renderToStaticMarkup(<>{backDatedBadge({ backDated: true, noticeRule: "Earned / Privilege Leave needs 7 days' notice" })}</>);
    expect(html).toContain('data-testid="leave-back-dated"');
    expect(html).toContain('>Back-dated</span>');
    expect(html).toContain('7 days&#x27; notice');
  });

  it('says so when the type needs no notice, and shows nothing for an on-time request', () => {
    expect(backDatedText({ noticeRule: null })).toMatch(/needs no advance notice/);
    expect(backDatedBadge({ backDated: false, noticeRule: null })).toBeNull();
  });
});

describe('Worked hours and the overtime multiplier', () => {
  it('deducts only what it is told (the recorded break beyond the paid allowance)', () => {
    expect(calculateWorkHours('09:00 AM', '06:00 PM', 0)).toBe(9);
    expect(calculateWorkHours('09:00 AM', '06:00 PM', 45)).toBe(8.25);
  });

  it('has one overtime multiplier, in payroll rules', () => {
    expect('overtimeRateMultiplier' in DEFAULT_SETTINGS.attendanceRules).toBe(false);
    expect(DEFAULT_SETTINGS.payrollRules.overtimeRateMultiplier).toBe(1.5);
  });
});
