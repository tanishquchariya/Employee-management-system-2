import { describe, expect, it } from 'vitest';
import { parseDayList } from './dayList';

/* The reminder schedule fields in Settings › Invoicing; the server applies the same rules. */
describe('reminder day lists', () => {
  const overdue = { min: 1, max: 365, maxItems: 10 };
  it('parses and sorts whole days', () => {
    expect(parseDayList('30, 1, 7,15', overdue)).toEqual({ days: [1, 7, 15, 30], error: null });
    expect(parseDayList('', overdue)).toEqual({ days: [], error: null });
  });
  it('refuses fractions, words, duplicates and out-of-range days', () => {
    expect(parseDayList('1, 7.5', overdue).error).toMatch(/Whole numbers/);
    expect(parseDayList('one', overdue).error).toMatch(/Whole numbers/);
    expect(parseDayList('7, 7', overdue).error).toMatch(/twice/);
    expect(parseDayList('0', overdue).error).toMatch(/between 1 and 365/);
    expect(parseDayList('45', { min: 1, max: 30, maxItems: 3 }).error).toMatch(/between 1 and 30/);
    expect(parseDayList('1,2,3,4', { min: 1, max: 30, maxItems: 3 }).error).toMatch(/At most 3/);
  });
});
