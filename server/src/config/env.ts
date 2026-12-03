import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

// Load the repository-root .env (server/src/config -> repo root, same depth from dist/config).
// Already-set process variables always win, so tests and deployments can override.
dotenv.config({ path: path.resolve(import.meta.dirname, '../../../.env'), quiet: true });

const booleanString = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    APP_URL: z.url().default('http://localhost:5173'),
    CORS_ORIGINS: z
      .string()
      .default('http://localhost:5173')
      .transform((v) =>
        v
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean),
      ),
    TRUST_PROXY: z.coerce.number().int().min(0).default(0),
    DEFAULT_COUNTRY_CODE: z
      .string()
      .regex(/^\d{1,3}$/)
      .default('91'),

    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(72).default(12),
    REMEMBER_ME_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
    PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().min(5).max(120).default(30),

    LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(5),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),

    /** IANA zone used for school-level dates (follow-ups "today", batch start/end dates). */
    SCHOOL_TIMEZONE: z
      .string()
      .default('Asia/Kolkata')
      .refine((tz) => {
        try {
          new Intl.DateTimeFormat('en-US', { timeZone: tz });
          return true;
        } catch {
          return false;
        }
      }, 'SCHOOL_TIMEZONE must be a valid IANA time zone'),
    /** Rolling window of materialized class sessions. */
    SESSION_GENERATION_HORIZON_DAYS: z.coerce.number().int().min(7).max(180).default(30),
    /** How often the in-process scheduler runs (0 disables it). */
    SCHEDULER_INTERVAL_MINUTES: z.coerce.number().int().min(0).max(1440).default(60),
    /** Join Class opens this many minutes before a session starts. */
    JOIN_WINDOW_MINUTES: z.coerce.number().int().min(0).max(180).default(15),
    /** Hours after a session ends before its unfinalized attendance is flagged overdue. */
    ATTENDANCE_OVERDUE_HOURS: z.coerce.number().int().min(1).max(720).default(24),

    /** Private file storage root (relative paths resolve from the server/ directory). */
    STORAGE_DIR: z.string().default('storage'),
    MAX_DOCUMENT_UPLOAD_MB: z.coerce.number().positive().max(25).default(5),
    MAX_PHOTO_UPLOAD_MB: z.coerce.number().positive().max(10).default(2),

    MAIL_TRANSPORT: z.enum(['console', 'smtp', 'memory']).default('console'),
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().int().positive().default(1025),
    SMTP_SECURE: booleanString,
    SMTP_USER: z.string().optional(),
    SMTP_PASSWORD: z.string().optional(),
    MAIL_FROM: z.string().default('Live Learning Platform <no-reply@example.com>'),
  })
  .superRefine((env, ctx) => {
    if (env.MAIL_TRANSPORT === 'smtp' && !env.SMTP_HOST) {
      ctx.addIssue({ code: 'custom', path: ['SMTP_HOST'], message: 'SMTP_HOST is required when MAIL_TRANSPORT=smtp' });
    }
    if (env.NODE_ENV === 'production' && env.JWT_ACCESS_SECRET.startsWith('replace-with')) {
      ctx.addIssue({ code: 'custom', path: ['JWT_ACCESS_SECRET'], message: 'Placeholder secret used in production' });
    }
  });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const details = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  // Logger depends on env, so fail fast with plain console output.
  console.error(`Invalid environment configuration:\n${details}`);
  process.exit(1);
}

export const env = parsed.data;
export const isProduction = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
