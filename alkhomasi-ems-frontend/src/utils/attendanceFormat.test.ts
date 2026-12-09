import { describe, expect, it } from 'vitest';
import { formatClock, formatDays, formatHours, sumHours, toTimeInputValue } from './attendanceFormat';

describe('toTimeInputValue', () => {
  it('converts the stored 12-hour clock to the 24-hour input value', () => {
    expect(toTimeInputValue('09:05 AM')).toBe('09:05');
    expect(toTimeInputValue('12:00 AM')).toBe('00:00');
    expect(toTimeInputValue('12:30 PM')).toBe('12:30');
    expect(toTimeInputValue('11:59 PM')).toBe('23:59');
    expect(toTimeInputValue('21:15')).toBe('21:15');
  });

  it('gives nothing rather than a guess for missing or broken values', () => {
    expect(toTimeInputValue(null)).toBe('');
    expect(toTimeInputValue('')).toBe('');
    expect(toTimeInputValue('25:00')).toBe('');
    expect(toTimeInputValue('soon')).toBe('');
  });
});

describe('formatClock', () => {
  it('shows both stored spellings the same way', () => {
    expect(formatClock('09:05')).toBe('09:05 AM');
    expect(formatClock('09:05 AM')).toBe('09:05 AM');
    expect(formatClock('18:30')).toBe('06:30 PM');
    expect(formatClock('00:15')).toBe('12:15 AM');
    expect(formatClock('12:00')).toBe('12:00 PM');
  });

  it('keeps missing as a dash and never invents a time', () => {
    expect(formatClock(null)).toBe('—');
    expect(formatClock('garbled')).toBe('garbled');
  });
});

describe('hours and days', () => {
  it('rounds away float noise and shows missing as a dash', () => {
    expect(formatHours(12.300000000000001)).toBe('12.3');
    expect(formatHours(undefined)).toBe('—');
    expect(sumHours([0.1, 0.2, null, 7.58])).toBe(7.88);
  });

  it('pluralises days and keeps half days', () => {
    expect(formatDays(1)).toBe('1 day');
    expect(formatDays(0.5)).toBe('0.5 days');
    expect(formatDays(3)).toBe('3 days');
    expect(formatDays(null)).toBe('—');
  });
});
