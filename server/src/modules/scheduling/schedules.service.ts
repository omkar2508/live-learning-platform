import { BatchScheduleStatus, BatchStatus, type BatchSchedule } from '@prisma/client';
import { AuditAction, recordAudit } from '../../common/audit/audit.service.js';
import { AppError, ErrorCode } from '../../common/errors.js';
import type { RequestMeta } from '../../common/request-meta.js';
import type { AuthContext } from '../../common/types.js';
import { env } from '../../config/env.js';
import { prisma, type TransactionClient } from '../../database/prisma.js';
import { addDays, dateToIso, isoToDate, maxDate, todayInZone } from '../../utils/time.js';
import { resolveBatchAccess } from '../batches/batches.service.js';
import type { ChangeScheduleInput, CreateScheduleInput } from './scheduling.schemas.js';
import { cancelSessionsFrom, generateForBatch, generateForSchedule } from './session-generation.service.js';

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return h * 60 + m;
};

function toScheduleDto(s: BatchSchedule) {
  return {
    id: s.id,
    batchId: s.batchId,
    dayOfWeek: s.dayOfWeek,
    startTime: s.startTime,
    durationMinutes: s.durationMinutes,
    timezone: s.timezone,
    effectiveFrom: dateToIso(s.effectiveFrom),
    effectiveUntil: s.effectiveUntil ? dateToIso(s.effectiveUntil) : null,
    status: s.status,
    endedAt: s.endedAt,
    endReason: s.endReason,
    replacedById: s.replacedById,
    createdAt: s.createdAt,
  };
}

/**
 * Two active weekly slots of the same batch may not overlap on the same weekday
 * during overlapping effective periods.
 */
export async function assertNoScheduleOverlap(
  db: TransactionClient,
  batchId: string,
  s: { dayOfWeek: number; startTime: string; durationMinutes: number; timezone: string },
  effectiveFrom: string,
  effectiveUntil: string | null,
  exceptId?: string,
) {
  const others = await db.batchSchedule.findMany({
    where: { batchId, status: BatchScheduleStatus.ACTIVE, dayOfWeek: s.dayOfWeek, ...(exceptId ? { id: { not: exceptId } } : {}) },
  });
  const start = toMinutes(s.startTime);
  const end = start + s.durationMinutes;
  for (const o of others) {
    const periodsOverlap = (!o.effectiveUntil || dateToIso(o.effectiveUntil) >= effectiveFrom) && (!effectiveUntil || effectiveUntil >= dateToIso(o.effectiveFrom));
    const oStart = toMinutes(o.startTime);
    if (periodsOverlap && o.timezone === s.timezone && start < oStart + o.durationMinutes && oStart < end) {
      throw new AppError(409, ErrorCode.SCHEDULE_CONFLICT, `Overlaps the existing ${o.startTime} schedule on the same day`);
    }
  }
}

async function loadRunningBatch(db: TransactionClient, batchId: string) {
  const batch = await db.batch.findUnique({ where: { id: batchId } });
  if (!batch) throw AppError.notFound('Batch not found');
  if (batch.status !== BatchStatus.UPCOMING && batch.status !== BatchStatus.ACTIVE) {
    throw new AppError(409, ErrorCode.BATCH_NOT_ACCEPTING, `Schedules of a ${batch.status.toLowerCase()} batch cannot change`);
  }
  return batch;
}

export async function listSchedules(actor: AuthContext, batchId: string) {
  await resolveBatchAccess(actor, batchId);
  const rows = await prisma.batchSchedule.findMany({ where: { batchId }, orderBy: [{ status: 'asc' }, { dayOfWeek: 'asc' }, { startTime: 'asc' }, { createdAt: 'desc' }] });
  return rows.map(toScheduleDto);
}

export async function createSchedule(actor: AuthContext, batchId: string, input: CreateScheduleInput, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM batches WHERE id = ${batchId}::uuid FOR UPDATE`;
    const batch = await loadRunningBatch(tx, batchId);
    const timezone = input.timezone ?? env.SCHOOL_TIMEZONE;
    const effectiveFrom = input.effectiveFrom ?? maxDate(todayInZone(timezone), dateToIso(batch.startDate));
    if (effectiveFrom < dateToIso(batch.startDate) || effectiveFrom > dateToIso(batch.endDate)) {
      throw new AppError(400, ErrorCode.OUTSIDE_BATCH_RANGE, 'The schedule must start within the batch dates');
    }
    await assertNoScheduleOverlap(tx, batchId, { ...input, timezone }, effectiveFrom, null);
    const schedule = await tx.batchSchedule.create({
      data: {
        batchId,
        dayOfWeek: input.dayOfWeek,
        startTime: input.startTime,
        durationMinutes: input.durationMinutes,
        timezone,
        effectiveFrom: isoToDate(effectiveFrom),
        createdByUserId: actor.userId,
      },
    });
    const generated = await generateForSchedule(tx, schedule, batch);
    await recordAudit(
      { actor, action: AuditAction.SCHEDULE_CREATED, entityType: 'BatchSchedule', entityId: schedule.id, metadata: { batchId, sessionsGenerated: generated }, meta },
      tx,
    );
    return { schedule: toScheduleDto(schedule), sessionsGenerated: generated };
  });
}

/**
 * Changes timing by versioning: the old schedule is end-dated (status ENDED), its future
 * SCHEDULED sessions from `effectiveFrom` on are cancelled with a visible reason (kept,
 * never silently moved), and a new schedule generates the new sessions.
 */
export async function changeSchedule(actor: AuthContext, scheduleId: string, input: ChangeScheduleInput, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    const old = await tx.batchSchedule.findUnique({ where: { id: scheduleId } });
    if (!old) throw AppError.notFound('Schedule not found');
    await tx.$queryRaw`SELECT id FROM batches WHERE id = ${old.batchId}::uuid FOR UPDATE`;
    if (old.status !== BatchScheduleStatus.ACTIVE) throw AppError.conflict('Only active schedules can be changed');
    const batch = await loadRunningBatch(tx, old.batchId);

    const timezone = input.timezone ?? old.timezone;
    const today = todayInZone(timezone);
    const effectiveFrom = input.effectiveFrom ?? maxDate(today, dateToIso(old.effectiveFrom));
    if (effectiveFrom < today) throw AppError.badRequest('A schedule change cannot take effect in the past');
    if (effectiveFrom > dateToIso(batch.endDate)) throw new AppError(400, ErrorCode.OUTSIDE_BATCH_RANGE, 'The change must take effect before the batch ends');

    const next = {
      dayOfWeek: input.dayOfWeek ?? old.dayOfWeek,
      startTime: input.startTime ?? old.startTime,
      durationMinutes: input.durationMinutes ?? old.durationMinutes,
      timezone,
    };
    await assertNoScheduleOverlap(tx, old.batchId, next, effectiveFrom, null, old.id);

    const cancelled = await cancelSessionsFrom(
      tx,
      { batchId: old.batchId, batchScheduleId: old.id, fromDate: effectiveFrom, timezone: old.timezone },
      `Schedule changed${input.reason ? `: ${input.reason}` : ''}`,
      actor.userId,
    );
    const created = await tx.batchSchedule.create({
      data: { batchId: old.batchId, ...next, effectiveFrom: isoToDate(effectiveFrom), createdByUserId: actor.userId },
    });
    const lastDay = addDays(effectiveFrom, -1);
    await tx.batchSchedule.update({
      where: { id: old.id },
      data: {
        status: BatchScheduleStatus.ENDED,
        effectiveUntil: isoToDate(maxDate(lastDay, dateToIso(old.effectiveFrom))),
        endedAt: new Date(),
        endedByUserId: actor.userId,
        endReason: input.reason ?? 'Replaced by a new schedule version',
        replacedById: created.id,
      },
    });
    const generated = await generateForSchedule(tx, created, batch);
    await recordAudit(
      {
        actor,
        action: AuditAction.SCHEDULE_CHANGED,
        entityType: 'BatchSchedule',
        entityId: created.id,
        reason: input.reason ?? null,
        metadata: { batchId: old.batchId, previousScheduleId: old.id, effectiveFrom, sessionsCancelled: cancelled, sessionsGenerated: generated },
        meta,
      },
      tx,
    );
    return { schedule: toScheduleDto(created), previous: toScheduleDto(await tx.batchSchedule.findUniqueOrThrow({ where: { id: old.id } })), sessionsCancelled: cancelled, sessionsGenerated: generated };
  });
}

export async function endSchedule(actor: AuthContext, scheduleId: string, input: { effectiveUntil?: string; reason: string }, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    const schedule = await tx.batchSchedule.findUnique({ where: { id: scheduleId } });
    if (!schedule) throw AppError.notFound('Schedule not found');
    if (schedule.status !== BatchScheduleStatus.ACTIVE) throw AppError.conflict('This schedule has already ended');
    const today = todayInZone(schedule.timezone);
    const until = input.effectiveUntil ?? today;
    if (until < today) throw AppError.badRequest('A schedule cannot end in the past');

    const cancelled = await cancelSessionsFrom(
      tx,
      { batchId: schedule.batchId, batchScheduleId: schedule.id, fromDate: addDays(until, 1), timezone: schedule.timezone },
      `Schedule ended: ${input.reason}`,
      actor.userId,
    );
    const updated = await tx.batchSchedule.update({
      where: { id: scheduleId },
      data: {
        status: BatchScheduleStatus.ENDED,
        effectiveUntil: isoToDate(maxDate(until, dateToIso(schedule.effectiveFrom))),
        endedAt: new Date(),
        endedByUserId: actor.userId,
        endReason: input.reason,
      },
    });
    await recordAudit(
      { actor, action: AuditAction.SCHEDULE_ENDED, entityType: 'BatchSchedule', entityId: scheduleId, reason: input.reason, metadata: { batchId: schedule.batchId, effectiveUntil: until, sessionsCancelled: cancelled }, meta },
      tx,
    );
    return { schedule: toScheduleDto(updated), sessionsCancelled: cancelled };
  });
}

/** Admin "extend the horizon now" (the scheduler does this periodically). */
export async function regenerateBatch(actor: AuthContext, batchId: string, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    await loadRunningBatch(tx, batchId);
    const created = await generateForBatch(tx, batchId);
    if (created > 0) {
      await recordAudit({ actor, action: AuditAction.SESSIONS_GENERATED, entityType: 'Batch', entityId: batchId, metadata: { created, source: 'manual' }, meta }, tx);
    }
    return { sessionsGenerated: created };
  });
}
