/**
 * The employment status model: allowed transitions and which fields each
 * status requires. Pure functions, shared by the employee service (single
 * edit, bulk status, removal, import) and the verification suite.
 *
 * Nothing here fills a gap. A missing exit date, reason or resignation date is
 * reported by name; the caller refuses the write.
 */
import {
  EMPLOYMENT_STATUSES, SEPARATION_REASONS, ALLOCATION_STATUSES, SEPARATED, NOTICE_PERIOD,
} from '../../models/employee.model.js';
import { ApiError } from '../../utils/ApiError.js';

/** Separated is terminal: a rehire is a new record. */
export const ALLOWED_STATUS_TRANSITIONS = Object.freeze({
  Active: ['On Leave', NOTICE_PERIOD, SEPARATED],
  'On Leave': ['Active', NOTICE_PERIOD, SEPARATED],
  [NOTICE_PERIOD]: ['Active', SEPARATED],
  [SEPARATED]: [],
});

/** Statuses a probation flag can apply to. */
export const PROBATION_STATUSES = Object.freeze(['Active', 'On Leave', NOTICE_PERIOD]);

/** The fields that make up the employment state; a payload touching any is re-checked. */
export const EMPLOYMENT_STATE_FIELDS = Object.freeze([
  'status', 'exitDate', 'separationReason', 'resignationDate', 'noticePeriodDays',
  'isProbation', 'probationEndDate', 'confirmationDate', 'allocationStatus', 'joinDate',
]);

export function assertValidStatusTransition(from, to) {
  if (from === to) return;
  const allowed = ALLOWED_STATUS_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    throw ApiError.unprocessable(
      `An employee cannot move from "${from}" to "${to}".`
        + (allowed.length ? ` Valid next states are: ${allowed.join(', ')}.` : ' This is a terminal state; a rehire is a new record.')
    );
  }
}

const blank = (value) => value === null || value === undefined || value === '';

/**
 * Every rule the given (merged) employment state breaks, as `{ field, message }`.
 * Empty means valid.
 */
export function employmentStateProblems(state) {
  const problems = [];
  const add = (field, message) => problems.push({ field, message });
  const { status } = state;

  if (!EMPLOYMENT_STATUSES.includes(status)) add('status', `Status must be one of: ${EMPLOYMENT_STATUSES.join(', ')}.`);
  if (!blank(state.separationReason) && !SEPARATION_REASONS.includes(state.separationReason)) {
    add('separationReason', `Separation reason must be one of: ${SEPARATION_REASONS.join(', ')}.`);
  }
  if (!blank(state.allocationStatus) && !ALLOCATION_STATUSES.includes(state.allocationStatus)) {
    add('allocationStatus', `Allocation status must be one of: ${ALLOCATION_STATUSES.join(', ')}.`);
  }

  if (status === SEPARATED) {
    if (blank(state.separationReason)) add('separationReason', 'A separation reason is required to separate an employee.');
    if (blank(state.exitDate)) add('exitDate', 'The last working day (exit date) is required to separate an employee.');
    if (state.separationReason === 'Resigned' && blank(state.resignationDate)) {
      add('resignationDate', 'The resignation date (when notice was given) is required when the reason is Resigned.');
    }
    if (state.isProbation === true) add('isProbation', 'Probation applies only to Active, On Leave or Notice Period employees.');
  } else if (status === NOTICE_PERIOD) {
    if (blank(state.resignationDate)) add('resignationDate', 'The resignation date is required for an employee serving notice.');
    if (blank(state.exitDate)) add('exitDate', 'The expected last working day (exit date) is required for an employee serving notice.');
    if (!blank(state.separationReason)) add('separationReason', 'A separation reason is recorded only once the employee is Separated.');
  } else if (EMPLOYMENT_STATUSES.includes(status)) {
    if (!blank(state.separationReason)) add('separationReason', `A separation reason cannot be set while the employee is ${status}.`);
    if (!blank(state.exitDate)) add('exitDate', `An exit date cannot be set while the employee is ${status}.`);
    if (!blank(state.resignationDate)) add('resignationDate', `A resignation date cannot be set while the employee is ${status}.`);
  }

  if (!blank(state.exitDate) && !blank(state.joinDate) && state.exitDate < state.joinDate) {
    add('exitDate', 'The exit date cannot fall before the join date.');
  }
  if (!blank(state.resignationDate) && !blank(state.exitDate) && state.resignationDate > state.exitDate) {
    add('resignationDate', 'The resignation date cannot fall after the last working day.');
  }
  if (!blank(state.probationEndDate) && !blank(state.joinDate) && state.probationEndDate < state.joinDate) {
    add('probationEndDate', 'The probation end date cannot fall before the join date.');
  }
  if (!blank(state.confirmationDate) && !blank(state.joinDate) && state.confirmationDate < state.joinDate) {
    add('confirmationDate', 'The confirmation date cannot fall before the join date.');
  }
  if (!blank(state.noticePeriodDays)) {
    const days = state.noticePeriodDays;
    if (!Number.isInteger(days) || days < 0 || days > 365) add('noticePeriodDays', 'Notice period must be a whole number of days from 0 to 365.');
  }
  return problems;
}

/** Throws a 422 naming every broken rule. `label` prefixes the message (e.g. an employee code). */
export function assertEmploymentState(state, label = '') {
  const problems = employmentStateProblems(state);
  if (problems.length) {
    throw ApiError.unprocessable(
      `${label ? `${label}: ` : ''}${problems.map((p) => p.message).join(' ')}`,
      problems
    );
  }
}

/** The employment-state fields of a stored record, normalised so absent reads as null. */
export function employmentStateOf(record) {
  const out = {};
  for (const field of EMPLOYMENT_STATE_FIELDS) {
    const value = record?.[field];
    out[field] = value === undefined || value === '' ? null : value;
  }
  out.isProbation = record?.isProbation === true;
  return out;
}

export default {
  ALLOWED_STATUS_TRANSITIONS, PROBATION_STATUSES, EMPLOYMENT_STATE_FIELDS,
  assertValidStatusTransition, employmentStateProblems, assertEmploymentState, employmentStateOf,
};
