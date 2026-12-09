import { describe, expect, it } from 'vitest';
import { formatCurrency, formatDate } from './utils';
import { dateKeyToLocalDate } from '../config/locale';

describe('dateKeyToLocalDate', () => {
  it('returns local midnight of the calendar date', () => {
    const d = dateKeyToLocalDate('2026-09-13');
    expect(d?.getFullYear()).toBe(2026);
    expect(d?.getMonth()).toBe(8);
    expect(d?.getDate()).toBe(13);
    expect(d?.getHours()).toBe(0);
  });

  it('rejects anything that is not a date key', () => {
    expect(dateKeyToLocalDate('13/09/2026')).toBeUndefined();
    expect(dateKeyToLocalDate('')).toBeUndefined();
  });
});

describe('formatDate', () => {
  it('formats a date key as the same calendar day in any zone (no UTC shift)', () => {
    expect(formatDate('2026-09-13', 'DD/MM/YYYY')).toBe('13/09/2026');
    expect(formatDate('2026-01-01', 'YYYY-MM-DD')).toBe('2026-01-01');
    expect(formatDate('2026-12-31', 'MM/DD/YYYY')).toBe('12/31/2026');
  });

  it('defaults to the Indian DD/MM/YYYY convention', () => {
    expect(formatDate('2026-03-05')).toBe('05/03/2026');
  });

  it('returns a dash for empty or invalid input', () => {
    expect(formatDate('')).toBe('-');
    expect(formatDate('not a date')).toBe('-');
  });
});

describe('formatCurrency', () => {
  it('uses the rupee symbol and lakh/crore grouping by default', () => {
    expect(formatCurrency(4200000)).toBe('₹42,00,000');
    expect(formatCurrency(1234.5)).toBe('₹1,234.50');
    expect(formatCurrency(1234567)).toBe('₹12,34,567');
    expect(formatCurrency(1234567.0)).toBe('₹12,34,567');
    expect(formatCurrency(1234567.05)).toBe('₹12,34,567.05');
  });

  it('shows a missing amount as missing, not as a figure', () => {
    expect(formatCurrency(Number.NaN)).toBe('—');
    expect(formatCurrency(undefined as unknown as number)).toBe('—');
    expect(formatCurrency(null as unknown as number)).toBe('—');
    expect(formatCurrency(0)).toBe('₹0');
  });

  it('renders the INR code as the rupee symbol and never converts to another currency', () => {
    expect(formatCurrency(1000, 'INR')).toBe('₹1,000');
    expect(formatCurrency(1000, 'EUR')).toBe('EUR 1,000');
  });

  it('honours an explicit symbol override', () => {
    expect(formatCurrency(100, 'Rs ')).toBe('Rs 100');
  });
});
