import { describe, expect, it } from 'vitest';
import { amountInWords } from './amountInWords';

describe('amountInWords', () => {
  it('spells zero and small amounts', () => {
    expect(amountInWords(0)).toBe('Rupees Zero Only');
    expect(amountInWords(1)).toBe('Rupees One Only');
    expect(amountInWords(15)).toBe('Rupees Fifteen Only');
    expect(amountInWords(999)).toBe('Rupees Nine Hundred Ninety Nine Only');
  });

  it('uses the Indian numbering system', () => {
    expect(amountInWords(100000)).toBe('Rupees One Lakh Only');
    expect(amountInWords(1050000)).toBe('Rupees Ten Lakh Fifty Thousand Only');
    expect(amountInWords(10000000)).toBe('Rupees One Crore Only');
    expect(amountInWords(1234567890)).toBe(
      'Rupees One Hundred Twenty Three Crore Forty Five Lakh Sixty Seven Thousand Eight Hundred Ninety Only'
    );
  });

  it('adds paise', () => {
    expect(amountInWords(12345678.5)).toBe(
      'Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight and Fifty Paise Only'
    );
    expect(amountInWords(0.05)).toBe('Rupees Zero and Five Paise Only');
    expect(amountInWords(0.1 + 0.2)).toBe('Rupees Zero and Thirty Paise Only');
    expect(amountInWords(1234567.05)).toBe(
      'Rupees Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven and Five Paise Only'
    );
  });

  it('never mentions dollars', () => {
    expect(amountInWords(54321.99)).not.toMatch(/dollar/i);
  });
});
