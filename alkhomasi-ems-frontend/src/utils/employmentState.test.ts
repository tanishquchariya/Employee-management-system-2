import { describe, it, expect } from 'vitest';
import { employmentStateProblems, VALID_STATUS_TRANSITIONS, CREATABLE_STATUSES, bulkStatusBlocker } from './employmentState';
import { validateCSVImportRow } from './employeeValidation';

describe('employment state rules (mirror of the server)', () => {
  it('Separated needs a reason and a last working day', () => {
    expect(Object.keys(employmentStateProblems({ status: 'Separated' })).sort()).toEqual(['exitDate', 'separationReason']);
  });
  it('a resignation also needs the resignation date', () => {
    expect(Object.keys(employmentStateProblems({ status: 'Separated', separationReason: 'Resigned', exitDate: '2026-10-31' })))
      .toEqual(['resignationDate']);
  });
  it('Notice Period needs the resignation date and expected last day', () => {
    expect(Object.keys(employmentStateProblems({ status: 'Notice Period' })).sort()).toEqual(['exitDate', 'resignationDate']);
  });
  it('a working status carries no exit date', () => {
    expect(Object.keys(employmentStateProblems({ status: 'Active', exitDate: '2026-10-31' }))).toEqual(['exitDate']);
  });
  it('Separated is terminal and cannot be created', () => {
    expect(VALID_STATUS_TRANSITIONS.Separated).toEqual([]);
    expect(CREATABLE_STATUSES).not.toContain('Separated');
  });
});

describe('CSV import row', () => {
  const dept = [{ id: 'd1', name: 'Engineering', code: 'ENG' }] as never[];
  const row = {
    FirstName: 'A', LastName: 'B', Email: 'a.b@company.com', Department: 'Engineering', Designation: 'Analyst',
    EmploymentType: 'Full-Time', JoinDate: '2026-10-01', BaseSalary: '600000',
  };
  it('sends no allocation (it is derived from project assignments) and refuses one in the file', () => {
    const res = validateCSVImportRow(row, 0, dept);
    expect(res.isValid).toBe(true);
    expect(res.rowData).not.toHaveProperty('allocationStatus');
    expect(validateCSVImportRow({ ...row, Allocation: 'Allocated' }, 0, dept).isValid).toBe(false);
    expect(res.rowData?.status).toBe('Active');
  });
  it('refuses a missing salary instead of supplying one', () => {
    const res = validateCSVImportRow({ ...row, BaseSalary: '' }, 0, dept);
    expect(res.isValid).toBe(false);
    expect(res.errors.join(' ')).toMatch(/salary is required/i);
  });
  it('refuses Notice Period without its dates and a legacy status', () => {
    expect(validateCSVImportRow({ ...row, Status: 'Notice Period' }, 0, dept).isValid).toBe(false);
    expect(validateCSVImportRow({ ...row, Status: 'Probation' }, 0, dept).isValid).toBe(false);
  });
});

describe('bulk status moves', () => {
  it('names who cannot make the move and lets valid moves through', () => {
    expect(bulkStatusBlocker({ status: 'Active' }, 'Notice Period')).toBeNull();
    expect(bulkStatusBlocker({ status: 'Notice Period' }, 'Active')).toBeNull();
    expect(bulkStatusBlocker({ status: 'Active' }, 'Active')).toBe('already Active');
    expect(bulkStatusBlocker({ status: 'Separated' }, 'Active')).toBe('Separated is final');
    expect(bulkStatusBlocker({ status: 'Notice Period' }, 'On Leave')).toBe('cannot move from Notice Period to On Leave');
  });
});
