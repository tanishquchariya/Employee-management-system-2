import { describe, expect, it } from 'vitest';
import { keyToDisplay, parseTypedDate, typedDateProblem } from './dateInput';

describe('shared date field', () => {
  it('shows a stored key as DD/MM/YYYY', () => {
    expect(keyToDisplay('2026-11-08')).toBe('08/11/2026');
    expect(keyToDisplay('')).toBe('');
    expect(keyToDisplay(undefined)).toBe('');
  });

  it('reads DD/MM/YYYY, never MM/DD', () => {
    expect(parseTypedDate('08/11/2026')).toBe('2026-11-08');
    expect(parseTypedDate('8/11/2026')).toBe('2026-11-08');
    expect(parseTypedDate('08-11-2026')).toBe('2026-11-08');
    expect(parseTypedDate('13/12/2026')).toBe('2026-12-13');
    expect(parseTypedDate('12/13/2026')).toBeNull(); // month 13
  });

  it('accepts a pasted YYYY-MM-DD', () => {
    expect(parseTypedDate('2026-02-28')).toBe('2026-02-28');
  });

  it('refuses impossible or partial dates instead of guessing', () => {
    expect(parseTypedDate('31/02/2026')).toBeNull();
    expect(parseTypedDate('29/02/2027')).toBeNull();
    expect(parseTypedDate('29/02/2028')).toBe('2028-02-29');
    expect(parseTypedDate('08/11/26')).toBeNull();
    expect(parseTypedDate('08/11')).toBeNull();
    expect(parseTypedDate('soon')).toBeNull();
  });

  it('explains what is wrong, including bounds', () => {
    expect(typedDateProblem('')).toBeNull();
    expect(typedDateProblem('31/02/2026')).toBe('Enter the date as DD/MM/YYYY.');
    expect(typedDateProblem('01/01/2026', '2026-03-01')).toBe('Must be on or after 01/03/2026.');
    expect(typedDateProblem('01/12/2026', undefined, '2026-10-27')).toBe('Must be on or before 27/10/2026.');
    expect(typedDateProblem('15/06/2026', '2026-01-01', '2026-12-31')).toBeNull();
  });
});
