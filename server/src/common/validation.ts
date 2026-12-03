import { z } from 'zod';
import { normalizePhone } from '../utils/phone.js';

/** Accepts common phone formats and outputs normalized E.164. */
export const phoneSchema = z
  .string({ error: 'Phone number is required' })
  .trim()
  .min(1, 'Phone number is required')
  .max(25, 'Phone number is too long')
  .transform((value, ctx) => {
    const normalized = normalizePhone(value);
    if (!normalized) {
      ctx.addIssue({ code: 'custom', message: 'Enter a valid phone number' });
      return z.NEVER;
    }
    return normalized;
  });

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

/** Password policy applied to every password a human chooses. */
export const passwordSchema = z
  .string({ error: 'Password is required' })
  .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Password must be at most ${PASSWORD_MAX_LENGTH} characters`)
  .regex(/[a-z]/, 'Password must contain a lowercase letter')
  .regex(/[A-Z]/, 'Password must contain an uppercase letter')
  .regex(/\d/, 'Password must contain a number');

/** Optional email: empty strings become null so the field can be cleared. */
export const optionalEmailSchema = z
  .union([z.literal(''), z.null(), z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address').max(254))])
  .optional()
  .transform((v) => (v === '' ? null : v));

export const fullNameSchema = z
  .string({ error: 'Full name is required' })
  .trim()
  .min(2, 'Full name must be at least 2 characters')
  .max(120, 'Full name must be at most 120 characters');

export const uuidParamSchema = z.object({ id: z.uuid('Invalid id') });

/** Calendar date in YYYY-MM-DD form (no time component). */
export const isoDateSchema = z.iso.date('Use the format YYYY-MM-DD');

/** Local wall-clock time "HH:MM" (24h). */
export const localTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour time HH:MM');

export const timeZoneSchema = z
  .string()
  .min(1)
  .max(64)
  .refine((tz) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, 'Unknown time zone');

/** V1 class lengths: exactly 60 or 120 minutes (90 is not allowed). */
export const classDurationSchema = z.union([z.literal(60), z.literal(120)], {
  error: 'Class duration must be 60 or 120 minutes',
});

export const reasonSchema = z.string().trim().min(3, 'A reason is required').max(500);
export const optionalReasonSchema = z.string().trim().max(500).optional();

/** ISO date-time with offset, e.g. 2026-12-01T10:00:00+05:30 or ...Z */
export const instantSchema = z.iso.datetime({ offset: true }).transform((v) => new Date(v));
