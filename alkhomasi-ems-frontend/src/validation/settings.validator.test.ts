import { describe, expect, it } from 'vitest';
import { payrollRulesSchema } from './settings.validator';

describe('payrollRulesSchema.payFrequency', () => {
  const field = payrollRulesSchema.shape.payFrequency;

  it('accepts Monthly', () => {
    expect(field.safeParse('Monthly').success).toBe(true);
  });

  it.each(['Weekly', 'Bi-Weekly', 'Semi-Monthly'])('refuses %s with a clear message (payroll runs monthly only)', (value) => {
    const result = field.safeParse(value);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toMatch(/monthly only/i);
  });
});
