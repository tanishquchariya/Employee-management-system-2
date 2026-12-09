import type { EmploymentStatus, Employee } from '../types/employee';
import { SEPARATION_REASONS, ALLOCATION_STATUSES } from '../types/employee';

/**
 * Mirrors the server's employees/employmentState.js so the form can name a
 * missing field before submit. The server stays the authority.
 */
export const VALID_STATUS_TRANSITIONS: Record<EmploymentStatus, EmploymentStatus[]> = {
  Active: ['On Leave', 'Notice Period', 'Separated'],
  'On Leave': ['Active', 'Notice Period', 'Separated'],
  'Notice Period': ['Active', 'Separated'],
  Separated: [], // Terminal: a rehire is a new record.
};

/** Why an employee cannot be bulk-moved to `target` (already there, or not a valid transition), or null. */
export function bulkStatusBlocker(employee: Pick<Employee, 'status'>, target: EmploymentStatus): string | null {
  if (employee.status === target) return `already ${target}`;
  if (!(VALID_STATUS_TRANSITIONS[employee.status] ?? []).includes(target)) {
    return employee.status === 'Separated' ? 'Separated is final' : `cannot move from ${employee.status} to ${target}`;
  }
  return null;
}

/** Statuses a record may be created with. */
export const CREATABLE_STATUSES: EmploymentStatus[] = ['Active', 'On Leave', 'Notice Period'];

export type EmploymentStateFields = Pick<
  Employee,
  'status' | 'exitDate' | 'separationReason' | 'resignationDate' | 'noticePeriodDays'
  | 'isProbation' | 'probationEndDate' | 'confirmationDate' | 'allocationStatus' | 'joinDate'
>;

const blank = (v: unknown) => v === null || v === undefined || v === '';

/** Every rule the state breaks, keyed by field (first message per field). */
export function employmentStateProblems(state: Partial<EmploymentStateFields>): Record<string, string> {
  const out: Record<string, string> = {};
  const add = (field: string, message: string) => { if (!out[field]) out[field] = message; };
  const { status } = state;

  if (!blank(state.separationReason) && !SEPARATION_REASONS.includes(state.separationReason as never)) {
    add('separationReason', `Separation reason must be one of: ${SEPARATION_REASONS.join(', ')}.`);
  }
  if (!blank(state.allocationStatus) && !ALLOCATION_STATUSES.includes(state.allocationStatus as never)) {
    add('allocationStatus', `Allocation must be one of: ${ALLOCATION_STATUSES.join(', ')}.`);
  }

  if (status === 'Separated') {
    if (blank(state.separationReason)) add('separationReason', 'Choose a separation reason.');
    if (blank(state.exitDate)) add('exitDate', 'The last working day is required.');
    if (state.separationReason === 'Resigned' && blank(state.resignationDate)) {
      add('resignationDate', 'The resignation date is required when the reason is Resigned.');
    }
  } else if (status === 'Notice Period') {
    if (blank(state.resignationDate)) add('resignationDate', 'The resignation date is required.');
    if (blank(state.exitDate)) add('exitDate', 'The expected last working day is required.');
  } else if (status) {
    if (!blank(state.exitDate)) add('exitDate', `An exit date cannot be set while ${status}.`);
    if (!blank(state.resignationDate)) add('resignationDate', `A resignation date cannot be set while ${status}.`);
  }

  if (!blank(state.exitDate) && !blank(state.joinDate) && String(state.exitDate) < String(state.joinDate)) {
    add('exitDate', 'The exit date cannot fall before the join date.');
  }
  if (!blank(state.resignationDate) && !blank(state.exitDate) && String(state.resignationDate) > String(state.exitDate)) {
    add('resignationDate', 'The resignation date cannot fall after the last working day.');
  }
  if (!blank(state.noticePeriodDays)) {
    const days = Number(state.noticePeriodDays);
    if (!Number.isInteger(days) || days < 0 || days > 365) add('noticePeriodDays', 'Enter whole days from 0 to 365, or leave blank for the organisation default.');
  }
  return out;
}

/** "Not set" for a missing value — never a guess. */
export const orNotSet = (value: string | number | null | undefined) =>
  value === null || value === undefined || value === '' ? 'Not set' : String(value);
