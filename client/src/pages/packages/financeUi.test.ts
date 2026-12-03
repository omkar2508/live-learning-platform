import { describe, expect, it } from 'vitest';
import { formatMoney, validAmount } from './financeUi';

describe('finance UI helpers', () => {
  it('formats INR amounts from API strings', () => {
    expect(formatMoney('1500.00')).toMatch(/1,500\.00/);
    expect(formatMoney('-10.00')).toMatch(/10\.00/);
    expect(formatMoney(null)).toBe('—');
  });

  it('validates amounts like the server (positive, at most 2 decimals; signed for adjustments)', () => {
    expect(validAmount('100')).toBe(true);
    expect(validAmount('100.5')).toBe(true);
    expect(validAmount('100.555')).toBe(false);
    expect(validAmount('0')).toBe(false);
    expect(validAmount('-5')).toBe(false);
    expect(validAmount('-5', true)).toBe(true);
    expect(validAmount('0', true)).toBe(false);
    expect(validAmount('abc')).toBe(false);
  });
});
