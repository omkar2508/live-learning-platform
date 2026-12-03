import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { prisma } from '../database/prisma.js';
import { advanceBatchStatuses } from '../modules/batches/batches.service.js';
import { generateAll } from '../modules/scheduling/session-generation.service.js';
import { detectOverdueAttendance, materializeUpcomingRosters } from '../modules/attendance/attendance.service.js';
import { expirePackages } from '../modules/packages/packages.service.js';

/** Arbitrary constant identifying this job's Postgres advisory lock. */
const LOCK_KEY = 73_510_001;

/**
 * One scheduler tick. A transaction-scoped advisory lock ensures that with several API
 * instances only one runs at a time; every step is idempotent, so a crashed or repeated
 * tick is harmless (retries simply redo the remaining work).
 *
 * This is the smallest suitable implementation until Redis/BullMQ is introduced; the
 * API never relies on it for correctness (schedule changes generate synchronously).
 */
export async function runSchedulerTick() {
  const started = Date.now();
  try {
    // The lock is transaction-scoped: it is held by this transaction's connection until the
    // transaction ends and is released automatically, even on a crash (a session-level lock
    // could be taken and released on different pooled connections).
    return await prisma.$transaction(
      async (tx) => {
        const locked = await tx.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(${LOCK_KEY}) AS ok`;
        if (!locked[0]?.ok) {
          logger.debug('Scheduler tick skipped: another instance holds the lock');
          return null;
        }
        const statuses = await advanceBatchStatuses();
        const generated = await generateAll();
        // Module 6/7: expiry is also enforced at operation time; this only updates statuses.
        const packagesExpired = await expirePackages();
        const attendanceRowsMaterialized = await materializeUpcomingRosters();
        // Detection only: attendance is never auto-finalized and units are never auto-deducted.
        const overdueAttendanceSessions = await detectOverdueAttendance();
        if (overdueAttendanceSessions > 0) logger.warn({ overdueAttendanceSessions }, 'Sessions with overdue (unfinalized) attendance');
        const summary = { ...statuses, sessionsGenerated: generated, packagesExpired, attendanceRowsMaterialized, overdueAttendanceSessions, ms: Date.now() - started };
        logger.info(summary, 'Scheduler tick completed');
        return summary;
      },
      { timeout: 10 * 60_000, maxWait: 10_000 },
    );
  } catch (err) {
    logger.error({ err }, 'Scheduler tick failed; it will be retried on the next run');
    return null;
  }
}

/** Starts the periodic scheduler (disabled when SCHEDULER_INTERVAL_MINUTES=0). Returns a stop function. */
export function startScheduler() {
  if (env.SCHEDULER_INTERVAL_MINUTES === 0) {
    logger.info('Scheduler disabled (SCHEDULER_INTERVAL_MINUTES=0)');
    return () => undefined;
  }
  void runSchedulerTick();
  const timer = setInterval(() => void runSchedulerTick(), env.SCHEDULER_INTERVAL_MINUTES * 60_000);
  timer.unref();
  logger.info({ everyMinutes: env.SCHEDULER_INTERVAL_MINUTES, horizonDays: env.SESSION_GENERATION_HORIZON_DAYS }, 'Scheduler started');
  return () => clearInterval(timer);
}
