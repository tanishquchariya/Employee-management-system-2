import { describe, expect, it } from 'vitest';
import { fromSavedReportDoc, toSavedReportBody } from './reportEngine';

describe('saved report templates', () => {
  it('sends the view inside filters, which is all the API keeps', () => {
    const body = toSavedReportBody({
      name: ' Payroll Q3 ', description: '', reportType: 'payroll', departmentId: 'Finance',
      dateRange: 'last-quarter', searchQuery: ' analyst ', isShared: true,
    });
    expect(body).toEqual({
      name: 'Payroll Q3', description: '', reportType: 'payroll', isShared: true,
      filters: { dateRange: 'last-quarter', departmentName: 'Finance', searchQuery: 'analyst' },
    });
    expect(body).not.toHaveProperty('createdBy');
  });

  it('leaves "All" and an empty search out', () => {
    expect(toSavedReportBody({ name: 'x', description: '', reportType: 'leave', departmentId: 'All', dateRange: 'all', searchQuery: '' }).filters)
      .toEqual({ dateRange: 'all' });
  });

  it('reads a stored template back with the author name, not an id', () => {
    const t = fromSavedReportDoc({
      id: 'r1', name: 'Payroll Q3', reportType: 'payroll', createdAt: '2026-10-01T00:00:00Z',
      filters: { dateRange: 'last-quarter', departmentName: 'Finance' }, createdBy: 'u1', createdByName: 'Rachel Green',
    });
    expect(t).toMatchObject({ departmentId: 'Finance', dateRange: 'last-quarter', searchQuery: '', createdBy: 'Rachel Green', createdById: 'u1', description: '' });
    expect(fromSavedReportDoc({ id: 'r2', name: 'x', reportType: 'leave', createdAt: '' }).departmentId).toBe('All');
  });
});
