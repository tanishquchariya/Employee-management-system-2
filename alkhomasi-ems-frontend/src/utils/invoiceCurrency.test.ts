import { describe, expect, it } from 'vitest';
import { formatExchangeRate, formatInvoiceAmount } from './invoiceCurrency';
import { amountInWordsIn } from './amountInWords';

/* Same samples as the backend's verify-india-locale, so the two cannot drift. */
describe('invoice currency formatting', () => {
  it('prints INR with Indian grouping and paise', () => {
    expect(formatInvoiceAmount(1234567.5, 'INR')).toBe('₹12,34,567.50');
    expect(formatInvoiceAmount(118000, 'INR')).toBe('₹1,18,000.00');
  });

  it('prints a foreign currency with its code and international grouping', () => {
    expect(formatInvoiceAmount(1234567.5, 'USD')).toBe('USD 1,234,567.50');
    expect(formatInvoiceAmount(8500, 'AED')).toBe('AED 8,500.00');
    expect(formatInvoiceAmount(120000, 'JPY')).toBe('JPY 120,000');
  });

  it('prints an exchange rate exactly as recorded, not rounded to paise', () => {
    expect(formatExchangeRate(83.4567)).toBe('₹83.4567');
    expect(formatExchangeRate(83.25)).toBe('₹83.25');
    expect(formatExchangeRate(null)).toBe('—');
  });

  it('shows a missing amount as missing', () => {
    expect(formatInvoiceAmount(null, 'USD')).toBe('—');
    expect(formatInvoiceAmount(undefined, 'INR')).toBe('—');
  });
});

describe('amount in words in the invoice currency', () => {
  it('keeps rupees in lakh and crore', () => {
    expect(amountInWordsIn(1234567.05, 'INR')).toBe('Rupees Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven and Five Paise Only');
  });

  it('uses the currency units and the international system abroad', () => {
    expect(amountInWordsIn(1234567.5, 'USD')).toBe('US Dollars One Million Two Hundred Thirty Four Thousand Five Hundred Sixty Seven and Fifty Cents Only');
    expect(amountInWordsIn(8500, 'AED')).toBe('UAE Dirhams Eight Thousand Five Hundred Only');
    expect(amountInWordsIn(2500000000, 'EUR')).toBe('Euros Two Billion Five Hundred Million Only');
    expect(amountInWordsIn(120000, 'JPY')).toBe('Japanese Yen One Hundred Twenty Thousand Only');
  });

  it('says nothing for an unknown currency or a missing amount', () => {
    expect(amountInWordsIn(100, 'XXX')).toBe('');
    expect(amountInWordsIn(null, 'USD')).toBe('');
  });
});
