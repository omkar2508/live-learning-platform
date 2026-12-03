import { BatchScheduleStatus, BatchStatus, ClassSessionStatus, type BatchSchedule } from '@prisma/client';
import { AuditAction, recordAudit } from '../../common/audit/audit.service.js';
import { env } from '../../config/env.js';
import { prisma, type TransactionClient } from '../../database/prisma.js';
import { addDays, dateToIso, isoWeekday, maxDate, minDate, startOfDayUtc, todayInZone, zonedTimeToUtc } from '../../utils/time.js';

type Db = TransactionClient | typeof prisma;

interface GenerateOptions {
  now?: Date;
  horizonDays?: number;
}

/**
 * Materializes ClassSession rows for one schedule inside the rolling horizon.
 *
 * - Occurrences are computed on the schedule's *local* calendar and wall-clock time in its
 *   IANA zone, then converted to UTC per date (so DST shifts keep the local time).
 * - Never outside [effectiveFrom, effectiveUntil] ∩ [batch.startDate, batch.endDate].
 * - Idempotent: UNIQUE(batch_schedule_id, scheduled_start_at) + skipDuplicates means
 *   re-running never duplicates, and a cancelled/rescheduled occurrence is never recreated.
 */
export async function generateForSchedule(
  db: Db,
  schedule: BatchSchedule,
  batch: { id: string; startDate: Date; endDate: Date; status: BatchStatus; primaryTeacherProfileId: string },
  options: GenerateOptions = {},
): Promise<number> {
  if (schedule.status !== BatchScheduleStatus.ACTIVE) return 0;
  if (batch.status !== BatchStatus.UPCOMING && batch.status !== BatchStatus.ACTIVE) return 0;

  const now = options.now ?? new Date();
  const horizon = options.horizonDays ?? env.SESSION_GENERATION_HORIZON_DAYS;
  const today = todayInZone(schedule.timezone, now);

  const from = maxDate(maxDate(today, dateToIso(schedule.effectiveFrom)), dateToIso(batch.startDate));
  let until = minDate(addDays(today, horizon), dateToIso(batch.endDate));
  if (schedule.effectiveUntil) until = minDate(until, dateToIso(schedule.effectiveUntil));
  if (from > until) return 0;

  const rows = [];
  for (let d = from; d <= until; d = addDays(d, 1)) {
    if (isoWeekday(d) !== schedule.dayOfWeek) continue;
    const start = zonedTimeToUtc(d, schedule.startTime, schedule.timezone);
    if (start <= now) continue; // never materialize an occurrence that has already begun
    rows.push({
      batchId: batch.id,
      batchScheduleId: schedule.id,
      scheduledStartAt: start,
      scheduledEndAt: new Date(start.getTime() + schedule.durationMinutes * 60_000),
      durationMinutes: schedule.durationMinutes,
      scheduledTeacherProfileId: batch.primaryTeacherProfileId,
      actualTeacherProfileId: batch.primaryTeacherProfileId,
      timezone: schedule.timezone,
    });
  }
  if (rows.length === 0) return 0;
  const result = await db.classSession.createMany({ data: rows, skipDuplicates: true });
  return result.count;
}

/** Generates for every active schedule of one batch. */
export async function generateForBatch(db: Db, batchId: string, options: GenerateOptions = {}) {
  const batch = await db.batch.findUniqueOrThrow({ where: { id: batchId } });
  const schedules = await db.batchSchedule.findMany({ where: { batchId, status: BatchScheduleStatus.ACTIVE } });
  let created = 0;
  for (const s of schedules) created += await generateForSchedule(db, s, batch, options);
  return created;
}

/** Background entry point: extends the horizon for all running batches. Safe to rerun. */
export async function generateAll(options: GenerateOptions = {}) {
  const batches = await prisma.batch.findMany({
    where: { status: { in: [BatchStatus.UPCOMING, BatchStatus.ACTIVE] } },
    select: { id: true },
  });
  let total = 0;
  for (const b of batches) {
    const created = await generateForBatch(prisma, b.id, options);
    if (created > 0) {
      await recordAudit({ action: AuditAction.SESSIONS_GENERATED, entityType: 'Batch', entityId: b.id, metadata: { created, source: 'scheduler' } });
    }
    total += created;
  }
  return total;
}

/**
 * Cancels SCHEDULED sessions (optionally of one schedule) starting at/after a local date.
 * Used when a schedule changes or ends, or a batch stops — sessions are kept, never deleted.
 */
export async function cancelSessionsFrom(
  db: Db,
  where: { batchId: string; batchScheduleId?: string; fromDate: string; timezone: string },
  reason: string,
  actorUserId: string | null,
) {
  const from = startOfDayUtc(where.fromDate, where.timezone);
  const now = new Date();
  const sessionWhere = {
    batchId: where.batchId,
    ...(where.batchScheduleId ? { batchScheduleId: where.batchScheduleId } : {}),
    status: ClassSessionStatus.SCHEDULED,
    scheduledStartAt: { gte: from > now ? from : now },
  };
  // Only future sessions are cancelled here, so their attendance rows are drafts at most.
  await db.attendance.deleteMany({ where: { finalizedAt: null, classSession: sessionWhere } });
  const result = await db.classSession.updateMany({
    where: sessionWhere,
    data: { status: ClassSessionStatus.CANCELLED, statusReason: reason, statusChangedByUserId: actorUserId, statusChangedAt: now },
  });
  return result.count;
}
