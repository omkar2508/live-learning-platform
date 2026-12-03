import { Prisma } from '@prisma/client';
import { z } from 'zod';

/**
 * Money helpers. All arithmetic uses Prisma.Decimal (decimal.js) — never JS floats.
 * Amounts travel through the API as strings with two decimals ("1500.00").
 */
export const Decimal = Prisma.Decimal;
export type Decimal = Prisma.Decimal;

export const ZERO = new Decimal(0);

export const sum = (values: (Decimal | string | number)[]) => values.reduce<Decimal>((acc, v) => acc.plus(new Decimal(v)), ZERO);

export const money = (d: Decimal | string | number) => new Decimal(d).toFixed(2);

/** Accepts "1500", "1500.5", "1500.50" or a number; at most 2 decimals; returns a Decimal. */
export function amountSchema(opts: { min?: 'positive' | 'non-negative' | 'non-zero'; max?: number } = {}) {
  const { min = 'positive', max = 10_000_000 } = opts;
  return z
    .union([z.string().trim(), z.number()])
    .transform((v, ctx) => {
      const text = typeof v === 'number' ? String(v) : v;
      if (!/^-?\d+(\.\d{1,2})?$/.test(text)) {
        ctx.addIssue({ code: 'custom', message: 'Enter an amount with at most 2 decimal places' });
        return z.NEVER;
      }
      const d = new Decimal(text);
      if (min === 'positive' && d.lte(0)) ctx.addIssue({ code: 'custom', message: 'Amount must be greater than zero' });
      if (min === 'non-negative' && d.lt(0)) ctx.addIssue({ code: 'custom', message: 'Amount cannot be negative' });
      if (min === 'non-zero' && d.eq(0)) ctx.addIssue({ code: 'custom', message: 'Amount cannot be zero' });
      if (d.abs().gt(max)) ctx.addIssue({ code: 'custom', message: `Amount cannot exceed ${max}` });
      return d;
    });
}
