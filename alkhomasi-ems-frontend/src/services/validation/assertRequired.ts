/**
 * Required-field guards for write paths.
 *
 * The service layer used to complete incomplete records with literals — an
 * absent salary became 85000, an absent manager became "Sophia Chen", an absent
 * payroll cycle became "August 2026". Every one produced a record that looked
 * complete and described nobody, and none of them raised anything.
 *
 * The rule this encodes: REJECT when the missing field changes what the record
 * MEANS; store empty when it merely describes it. A salary, a manager, a hire
 * date, an approver, a rating define the record — a record missing one is not
 * incomplete, it is wrong. A location on a clock-in, or a reason on an
 * adjustment, describes the record; blank there is honestly unknown, and
 * refusing a clock-in because the browser withheld a location would block
 * someone from starting work over metadata.
 */

export class IncompleteRecordError extends Error {
  public readonly missing: string[];

  constructor(entity: string, missing: string[]) {
    const fieldList = missing.map((f) => `"${f}"`).join(', ');
    super(
      `This ${entity} cannot be saved because ${missing.length === 1 ? 'a required field is' : 'required fields are'} missing: ${fieldList}. ` +
      'Supply the missing values and try again.'
    );
    this.name = 'IncompleteRecordError';
    this.missing = missing;
  }
}

/*
 * Declared as an assertion function so the compiler narrows the payload after
 * the call. Without that, every field the guard has just proven present still
 * reads as possibly-undefined downstream, and the natural fix is to reach for
 * the `|| 'default'` this module exists to remove.
 */

/** Present means not undefined, not null, and not an empty/whitespace string. */
function isPresent(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim() !== '';
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

/**
 * Throws unless every named field is present on the payload.
 *
 * Reports ALL missing fields rather than the first: a caller fixing a form one
 * rejected field at a time is a worse experience than the invention this
 * replaces, and would push people toward filling boxes with junk.
 *
 * Numeric zero counts as present. A zero salary or a zero-amount adjustment is
 * a decision someone made, not an absent value.
 */
export function assertRequired<T extends object, K extends keyof T & string>(
  payload: T | undefined | null,
  fields: K[],
  entity: string
): asserts payload is T & { [P in K]-?: NonNullable<T[P]> } {
  const record = (payload ?? {}) as Record<string, unknown>;
  const missing = fields.filter((field) => !isPresent(record[field]));
  if (missing.length) throw new IncompleteRecordError(entity, missing);
}

export default assertRequired;


/**
 * A rejected input, distinct from a server fault.
 *
 * Client-side validation failures were raised as bare `new Error(...)`, which
 * the UI's generic handler reported as a 500-style "SERVER_ERROR" — so a
 * mistyped email address looked to the user like the application had broken,
 * and looked to anyone reading logs like an outage.
 */
export class ValidationError extends Error {
  public readonly field?: string;
  public readonly isValidationError = true;

  constructor(message: string, field?: string) {
    super(message);
    this.name = 'ValidationError';
    this.field = field;
  }
}

/** True for an error that represents rejected input rather than a fault. */
export function isValidationError(error: unknown): error is ValidationError {
  return (error as ValidationError)?.isValidationError === true;
}
