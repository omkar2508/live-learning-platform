import { ipKeyGenerator, rateLimit, type Options } from 'express-rate-limit';
import type { Request } from 'express';
import { ErrorCode } from '../common/errors.js';
import { env } from '../config/env.js';
import { normalizePhone } from '../utils/phone.js';

const WINDOW_MS = 15 * 60 * 1000;

const handler: Options['handler'] = (_req, res, _next, options) => {
  res.status(options.statusCode).json({
    error: { code: ErrorCode.RATE_LIMITED, message: 'Too many attempts. Please try again later.' },
  });
};

/** IP + normalized phone, so one attacker cannot lock out every account and one account cannot be brute-forced from one IP. */
function ipAndPhoneKey(req: Request): string {
  const rawPhone = typeof req.body?.phone === 'string' ? req.body.phone : '';
  const phone = normalizePhone(rawPhone) ?? rawPhone.slice(0, 25);
  return `${ipKeyGenerator(req.ip ?? 'unknown')}:${phone}`;
}

/**
 * Rate limiters use the in-memory store for now; switch to a Redis store when Redis
 * is introduced so limits are shared across API instances.
 */
export function createRateLimiters() {
  return {
    /** Broad per-IP limit for all /auth endpoints. */
    auth: rateLimit({ windowMs: WINDOW_MS, limit: env.AUTH_RATE_LIMIT_MAX, standardHeaders: 'draft-8', legacyHeaders: false, handler }),
    /** Failed login attempts per IP + phone. Successful logins do not count. */
    login: rateLimit({
      windowMs: WINDOW_MS,
      limit: env.LOGIN_RATE_LIMIT_MAX,
      skipSuccessfulRequests: true,
      keyGenerator: ipAndPhoneKey,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler,
    }),
    /** Password-reset requests per IP + phone (limits email flooding). */
    forgotPassword: rateLimit({
      windowMs: 60 * 60 * 1000,
      limit: 5,
      keyGenerator: ipAndPhoneKey,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler,
    }),
  };
}

export type RateLimiters = ReturnType<typeof createRateLimiters>;
