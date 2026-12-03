import {
  BatchMembershipStatus,
  BatchScheduleStatus,
  BatchStatus,
  ClassSessionStatus,
  EnrollmentStatus,
  Prisma,
  SkillStatus,
} from '@prisma/client';
import { AuditAction, recordAudit } from '../../common/audit/audit.service.js';
import { AppError, ErrorCode } from '../../common/errors.js';
import { pageArgs, pageMeta } from '../../common/pagination.js';
import { batchPolicy, type BatchView } from '../../common/rbac/policies.js';
import type { RequestMeta } from '../../common/request-meta.js';
import type { AuthContext } from '../../common/types.js';
import { env } from '../../config/env.js';
import { prisma, type TransactionClient } from '../../database/prisma.js';
import { addDays, dateToIso, isoToDate, todayInZone } from '../../utils/time.js';
import { userNames } from '../enrollments/enrollments.service.js';
import { studentCode } from '../students/student.mapper.js';
import { assertEligibleTeacher } from '../teachers/teacher-eligibility.js';
import { cancelSessionsFrom, generateForBatch } from '../scheduling/session-generation.service.js';
import { assertNoScheduleOverlap } from '../scheduling/schedules.service.js';
import type { CreateBatchInput, ListBatchesQuery, UpdateBatchInput } from './batches.schemas.js';

type Actor = Pick<AuthContext, 'userId' | 'roles'> | null;

const ACCEPTING: BatchStatus[] = [BatchStatus.UPCOMING, BatchStatus.ACTIVE];

/** Allowed lifecycle moves. COMPLETED is terminal (continue teaching in a new batch). */
export const BATCH_TRANSITIONS: Record<BatchStatus, BatchStatus[]> = {
  [BatchStatus.UPCOMING]: [BatchStatus.ACTIVE, BatchStatus.INACTIVE],
  [BatchStatus.ACTIVE]: [BatchStatus.COMPLETED, BatchStatus.INACTIVE],
  [BatchStatus.INACTIVE]: [BatchStatus.UPCOMING, BatchStatus.ACTIVE],
  [BatchStatus.COMPLETED]: [],
};

const schoolToday = () => todayInZone(env.SCHOOL_TIMEZONE);

const batchInclude = {
  skill: { select: { id: true, name: true, status: true } },
  primaryTeacher: { include: { user: { select: { fullName: true } } } },
  _count: { select: { memberships: { where: { endAt: null } } } },
} satisfies Prisma.BatchInclude;

type BatchRow = Prisma.BatchGetPayload<{ include: typeof batchInclude }>;

function toBatchDto(b: BatchRow, upcomingSessions: number) {
  return {
    id: b.id,
    name: b.name,
    skill: b.skill,
    primaryTeacher: { teacherProfileId: b.primaryTeacherProfileId, fullName: b.primaryTeacher.user.fullName },
    startDate: dateToIso(b.startDate),
    endDate: dateToIso(b.endDate),
    description: b.description,
    status: b.status,
    activeMembers: b._count.memberships,
    upcomingSessions,
    createdAt: b.createdAt,
    updatedAt: b.updatedAt,
  };
}

async function upcomingCounts(db: TransactionClient | typeof prisma, batchIds: string[]) {
  if (batchIds.length === 0) return new Map<string, number>();
  const rows = await db.classSession.groupBy({
    by: ['batchId'],
    where: { batchId: { in: batchIds }, status: ClassSessionStatus.SCHEDULED, scheduledStartAt: { gt: new Date() } },
    _count: { _all: true },
    orderBy: { batchId: 'asc' },
  });
  return new Map(rows.map((r) => [r.batchId, (r._count as { _all: number })._all]));
}

async function loadBatchDto(db: TransactionClient | typeof prisma, id: string) {
  const b = await db.batch.findUniqueOrThrow({ where: { id }, include: batchInclude });
  return toBatchDto(b, (await upcomingCounts(db, [id])).get(id) ?? 0);
}

async function assertActiveSkill(db: TransactionClient, skillId: string) {
  const skill = await db.skill.findUnique({ where: { id: skillId } });
  if (!skill) throw AppError.badRequest('Skill does not exist');
  if (skill.status !== SkillStatus.ACTIVE) throw new AppError(409, ErrorCode.SKILL_INACTIVE, `${skill.name} is inactive`);
}

/** Loads a batch and the actor's view; 404 if missing, 403 without a relationship. */
export async function resolveBatchAccess(actor: AuthContext, batchId: string) {
  const batch = await prisma.batch.findUnique({ where: { id: batchId } });
  if (!batch) throw AppError.notFound('Batch not found');
  const view = await batchPolicy.view(actor, batch);
  if (!view) throw AppError.forbidden();
  return { batch, view };
}

// ---------------------------------------------------------------------------
// Batches
// ---------------------------------------------------------------------------

export async function listBatches(actor: AuthContext, query: ListBatchesQuery) {
  const range = (from?: string, to?: string) =>
    from || to ? { ...(from ? { gte: isoToDate(from) } : {}), ...(to ? { lte: isoToDate(to) } : {}) } : undefined;
  const startRange = range(query.startFrom, query.startTo);
  const endRange = range(query.endFrom, query.endTo);
  const where: Prisma.BatchWhereInput = {
    AND: [
      batchPolicy.listScope(actor),
      query.search ? { name: { contains: query.search, mode: 'insensitive' } } : {},
      query.skillId ? { skillId: query.skillId } : {},
      query.teacherProfileId ? { primaryTeacherProfileId: query.teacherProfileId } : {},
      query.status ? { status: query.status } : {},
      startRange ? { startDate: startRange } : {},
      endRange ? { endDate: endRange } : {},
    ],
  };
  const [total, rows] = await prisma.$transaction([
    prisma.batch.count({ where }),
    prisma.batch.findMany({ where, include: batchInclude, orderBy: [{ [query.sort]: query.order }, { createdAt: 'desc' }], ...pageArgs(query) }),
  ]);
  const counts = await upcomingCounts(prisma, rows.map((r) => r.id));
  return { data: rows.map((r) => toBatchDto(r, counts.get(r.id) ?? 0)), meta: pageMeta(query, total) };
}

export async function getBatch(actor: AuthContext, id: string) {
  const { view } = await resolveBatchAccess(actor, id);
  const dto = await loadBatchDto(prisma, id);
  const substitutes = await prisma.batchSubstitute.findMany({
    where: { batchId: id, removedAt: null },
    include: { teacherProfile: { include: { user: { select: { fullName: true } } } } },
    orderBy: { createdAt: 'asc' },
  });
  return {
    ...dto,
    view,
    substitutes: substitutes.map((s) => ({ id: s.id, teacherProfileId: s.teacherProfileId, fullName: s.teacherProfile.user.fullName, addedAt: s.createdAt })),
  };
}

/**
 * Creates the batch with its first schedule(s) and materializes the first sessions,
 * all in one transaction.
 */
export async function createBatch(actor: AuthContext, input: CreateBatchInput, meta: RequestMeta) {
  const today = schoolToday();
  if (input.endDate < today) throw AppError.badRequest('End date must not be in the past', [{ path: 'endDate', message: 'Past end date' }]);

  return prisma.$transaction(async (tx) => {
    await assertActiveSkill(tx, input.skillId);
    await assertEligibleTeacher(tx, input.primaryTeacherProfileId, input.skillId, { label: 'Primary teacher' });
    const batch = await tx.batch.create({
      data: {
        name: input.name,
        skillId: input.skillId,
        primaryTeacherProfileId: input.primaryTeacherProfileId,
        startDate: isoToDate(input.startDate),
        endDate: isoToDate(input.endDate),
        description: input.description ?? null,
        status: input.startDate <= today ? BatchStatus.ACTIVE : BatchStatus.UPCOMING,
        createdByUserId: actor.userId,
      },
    });
    for (const s of input.schedules) {
      const timezone = s.timezone ?? env.SCHOOL_TIMEZONE;
      await assertNoScheduleOverlap(tx, batch.id, { ...s, timezone }, input.startDate, input.endDate);
      await tx.batchSchedule.create({
        data: {
          batchId: batch.id,
          dayOfWeek: s.dayOfWeek,
          startTime: s.startTime,
          durationMinutes: s.durationMinutes,
          timezone,
          effectiveFrom: isoToDate(input.startDate),
          createdByUserId: actor.userId,
        },
      });
    }
    const generated = await generateForBatch(tx, batch.id);
    await recordAudit(
      { actor, action: AuditAction.BATCH_CREATED, entityType: 'Batch', entityId: batch.id, metadata: { schedules: input.schedules.length, sessionsGenerated: generated }, meta },
      tx,
    );
    return loadBatchDto(tx, batch.id);
  });
}

/**
 * Edits a running batch. Shortening the end date cancels (keeps) sessions after it;
 * changing the primary teacher moves future, non-substituted sessions to the new teacher.
 */
export async function updateBatch(actor: AuthContext, id: string, input: UpdateBatchInput, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM batches WHERE id = ${id}::uuid FOR UPDATE`;
    const batch = await tx.batch.findUnique({ where: { id } });
    if (!batch) throw AppError.notFound('Batch not found');
    if (batch.status === BatchStatus.COMPLETED) throw AppError.conflict('A completed batch is read-only. Create a new batch to continue teaching.');

    const today = schoolToday();
    const startDate = input.startDate ?? dateToIso(batch.startDate);
    const endDate = input.endDate ?? dateToIso(batch.endDate);
    if (input.startDate && input.startDate !== dateToIso(batch.startDate) && batch.status !== BatchStatus.UPCOMING) {
      throw AppError.conflict('The start date can only change before the batch starts');
    }
    if (endDate < startDate) throw AppError.badRequest('End date cannot be before the start date');
    if (input.endDate && input.endDate < today) throw AppError.badRequest('End date must not be in the past');

    let cancelled = 0;
    if (input.endDate && input.endDate < dateToIso(batch.endDate)) {
      cancelled = await cancelSessionsFrom(tx, { batchId: id, fromDate: addDays(input.endDate, 1), timezone: env.SCHOOL_TIMEZONE }, 'Batch end date moved earlier', actor.userId);
    }

    let teacherMoved = 0;
    if (input.primaryTeacherProfileId && input.primaryTeacherProfileId !== batch.primaryTeacherProfileId) {
      await assertEligibleTeacher(tx, input.primaryTeacherProfileId, batch.skillId, { label: 'Primary teacher' });
      const future = { batchId: id, status: ClassSessionStatus.SCHEDULED, scheduledStartAt: { gt: new Date() } };
      // Sessions without a substitute follow the new primary teacher; substituted ones keep their substitute.
      teacherMoved = (
        await tx.classSession.updateMany({
          where: { ...future, actualTeacherProfileId: batch.primaryTeacherProfileId },
          data: { scheduledTeacherProfileId: input.primaryTeacherProfileId, actualTeacherProfileId: input.primaryTeacherProfileId },
        })
      ).count;
      await tx.classSession.updateMany({ where: future, data: { scheduledTeacherProfileId: input.primaryTeacherProfileId } });
    }

    await tx.batch.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.startDate !== undefined ? { startDate: isoToDate(input.startDate) } : {}),
        ...(input.endDate !== undefined ? { endDate: isoToDate(input.endDate) } : {}),
        ...(input.primaryTeacherProfileId !== undefined ? { primaryTeacherProfileId: input.primaryTeacherProfileId } : {}),
      },
    });
    if (input.startDate) {
      await tx.batchSchedule.updateMany({
        where: { batchId: id, status: BatchScheduleStatus.ACTIVE, effectiveFrom: batch.startDate },
        data: { effectiveFrom: isoToDate(input.startDate) },
      });
    }
    const generated = await generateForBatch(tx, id);
    await recordAudit(
      {
        actor,
        action: AuditAction.BATCH_UPDATED,
        entityType: 'Batch',
        entityId: id,
        reason: input.reason ?? null,
        metadata: { changedFields: Object.keys(input).filter((k) => k !== 'reason'), sessionsCancelled: cancelled, sessionsMovedToNewTeacher: teacherMoved, sessionsGenerated: generated },
        meta,
      },
      tx,
    );
    return loadBatchDto(tx, id);
  });
}

/**
 * Lifecycle change. COMPLETED and INACTIVE stop the batch: active schedules end and future
 * sessions are cancelled (kept). COMPLETED also closes open memberships — students are
 * never migrated automatically.
 */
export async function setBatchStatusInTx(tx: TransactionClient, actor: Actor, id: string, to: BatchStatus, reason: string, meta?: RequestMeta) {
  await tx.$queryRaw`SELECT id FROM batches WHERE id = ${id}::uuid FOR UPDATE`;
  const batch = await tx.batch.findUnique({ where: { id } });
  if (!batch) throw AppError.notFound('Batch not found');
  if (!BATCH_TRANSITIONS[batch.status].includes(to)) {
    throw new AppError(409, ErrorCode.INVALID_STATUS_TRANSITION, `A batch cannot move from ${batch.status} to ${to}`, { allowed: BATCH_TRANSITIONS[batch.status] });
  }
  const today = schoolToday();
  if ((to === BatchStatus.ACTIVE || to === BatchStatus.UPCOMING) && dateToIso(batch.endDate) < today) {
    throw AppError.conflict('The batch end date has passed; extend it first');
  }

  let sessionsCancelled = 0;
  let membershipsClosed = 0;
  if (to === BatchStatus.COMPLETED || to === BatchStatus.INACTIVE) {
    await tx.batchSchedule.updateMany({
      where: { batchId: id, status: BatchScheduleStatus.ACTIVE },
      data: { status: BatchScheduleStatus.ENDED, effectiveUntil: isoToDate(today < dateToIso(batch.startDate) ? dateToIso(batch.startDate) : today), endedAt: new Date(), endedByUserId: actor?.userId ?? null, endReason: `Batch ${to.toLowerCase()}` },
    });
    sessionsCancelled = await cancelSessionsFrom(tx, { batchId: id, fromDate: today, timezone: env.SCHOOL_TIMEZONE }, `Batch ${to.toLowerCase()}: ${reason}`, actor?.userId ?? null);
  }
  if (to === BatchStatus.COMPLETED) {
    membershipsClosed = (
      await tx.batchMembership.updateMany({
        where: { batchId: id, endAt: null },
        data: { endAt: new Date(), status: BatchMembershipStatus.ENDED, openEnrollmentId: null, endedByUserId: actor?.userId ?? null, endReason: 'Batch completed' },
      })
    ).count;
  }
  await tx.batch.update({ where: { id }, data: { status: to } });
  await recordAudit(
    { actor, action: AuditAction.BATCH_STATUS_CHANGED, entityType: 'Batch', entityId: id, reason, metadata: { from: batch.status, to, sessionsCancelled, membershipsClosed }, ...(meta ? { meta } : {}) },
    tx,
  );
}

export async function setBatchStatus(actor: AuthContext, id: string, input: { status: BatchStatus; reason: string }, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    await setBatchStatusInTx(tx, actor, id, input.status, input.reason, meta);
    return loadBatchDto(tx, id);
  });
}

// ---------------------------------------------------------------------------
// Memberships
// ---------------------------------------------------------------------------

const membershipInclude = {
  enrollment: {
    include: {
      skill: { select: { id: true, name: true } },
      studentProfile: { include: { user: { select: { fullName: true, phone: true } } } },
    },
  },
  batch: { select: { id: true, name: true } },
} satisfies Prisma.BatchMembershipInclude;

type MembershipRow = Prisma.BatchMembershipGetPayload<{ include: typeof membershipInclude }>;

function toMembershipDto(m: MembershipRow, names: Map<string, string>, view: BatchView = 'full') {
  const student = m.enrollment.studentProfile;
  return {
    id: m.id,
    batch: m.batch,
    enrollmentId: m.enrollmentId,
    enrollmentStatus: m.enrollment.status,
    skill: m.enrollment.skill,
    student: {
      id: student.id,
      code: studentCode(student.id),
      fullName: student.user.fullName,
      // Teachers see who is in the batch, not their contact details.
      ...(view === 'full' ? { phone: student.user.phone } : {}),
    },
    status: m.status,
    isOpen: m.endAt === null,
    startAt: m.startAt,
    endAt: m.endAt,
    reason: m.reason,
    endReason: m.endReason,
    assignedBy: { userId: m.assignedByUserId, fullName: names.get(m.assignedByUserId) ?? 'Unknown' },
    endedBy: m.endedByUserId ? { userId: m.endedByUserId, fullName: names.get(m.endedByUserId) ?? 'Unknown' } : null,
  };
}

async function membershipDtos(rows: MembershipRow[], view: BatchView = 'full') {
  const names = await userNames(prisma, rows.flatMap((r) => [r.assignedByUserId, r.endedByUserId]));
  return rows.map((r) => toMembershipDto(r, names, view));
}

export async function listMembers(actor: AuthContext, batchId: string, status: 'active' | 'ended' | 'all') {
  const { view } = await resolveBatchAccess(actor, batchId);
  if (view === 'member') throw AppError.forbidden();
  const effective = view === 'teacher' ? 'active' : status;
  const rows = await prisma.batchMembership.findMany({
    where: { batchId, ...(effective === 'active' ? { endAt: null } : effective === 'ended' ? { endAt: { not: null } } : {}) },
    include: membershipInclude,
    orderBy: [{ endAt: { sort: 'desc', nulls: 'first' } }, { startAt: 'desc' }],
  });
  return membershipDtos(rows, view);
}

export async function enrollmentBatchHistory(actor: AuthContext, enrollmentId: string, resolveAccess: (a: AuthContext, id: string) => Promise<unknown>) {
  await resolveAccess(actor, enrollmentId);
  const rows = await prisma.batchMembership.findMany({ where: { enrollmentId }, include: membershipInclude, orderBy: { startAt: 'desc' } });
  return membershipDtos(rows);
}

async function assertBatchAccepting(tx: TransactionClient, batchId: string) {
  const batch = await tx.batch.findUnique({ where: { id: batchId } });
  if (!batch) throw AppError.notFound('Batch not found');
  if (!ACCEPTING.includes(batch.status)) {
    throw new AppError(409, ErrorCode.BATCH_NOT_ACCEPTING, `A ${batch.status.toLowerCase()} batch cannot accept new members`);
  }
  return batch;
}

/**
 * Adds an enrollment to a batch, inside the caller's transaction. Locks the enrollment so
 * concurrent adds serialize; UNIQUE(open_enrollment_id) is the database backstop.
 */
export async function addMembershipInTx(
  tx: TransactionClient,
  actor: AuthContext,
  batchId: string,
  input: { enrollmentId: string; reason?: string | undefined },
  meta: RequestMeta,
  auditAction: typeof AuditAction.BATCH_MEMBER_ADDED | typeof AuditAction.BATCH_MEMBER_MOVED = AuditAction.BATCH_MEMBER_ADDED,
) {
  await tx.$queryRaw`SELECT id FROM enrollments WHERE id = ${input.enrollmentId}::uuid FOR UPDATE`;
  const batch = await assertBatchAccepting(tx, batchId);
  const enrollment = await tx.enrollment.findUnique({ where: { id: input.enrollmentId }, include: { skill: true } });
  if (!enrollment) throw AppError.notFound('Enrollment not found');
  if (enrollment.status !== EnrollmentStatus.ACTIVE) {
    throw new AppError(409, ErrorCode.ENROLLMENT_INACTIVE, 'Only active enrollments can join a batch');
  }
  if (enrollment.skillId !== batch.skillId) {
    throw new AppError(409, ErrorCode.SKILL_MISMATCH, `This enrollment is for ${enrollment.skill.name}, not the batch skill`);
  }
  const open = await tx.batchMembership.findUnique({ where: { openEnrollmentId: input.enrollmentId }, include: { batch: { select: { id: true, name: true } } } });
  if (open) {
    throw new AppError(409, ErrorCode.ALREADY_IN_BATCH, `The student is already in batch "${open.batch.name}". Move them instead.`, {
      membershipId: open.id,
      batchId: open.batch.id,
    });
  }
  const membership = await tx.batchMembership.create({
    data: {
      enrollmentId: input.enrollmentId,
      batchId,
      assignedByUserId: actor.userId,
      reason: input.reason ?? null,
      openEnrollmentId: input.enrollmentId,
    },
    include: membershipInclude,
  });
  await recordAudit(
    { actor, action: auditAction, entityType: 'BatchMembership', entityId: membership.id, reason: input.reason ?? null, metadata: { batchId, enrollmentId: input.enrollmentId }, meta },
    tx,
  );
  return membership;
}

function translateUnique<T>(work: () => Promise<T>) {
  return work().catch((err: unknown) => {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new AppError(409, ErrorCode.ALREADY_IN_BATCH, 'The enrollment already has an open batch membership');
    }
    throw err;
  });
}

export async function addMember(actor: AuthContext, batchId: string, input: { enrollmentId: string; reason?: string | undefined }, meta: RequestMeta) {
  return translateUnique(async () => {
    const m = await prisma.$transaction((tx) => addMembershipInTx(tx, actor, batchId, input, meta));
    return (await membershipDtos([m]))[0]!;
  });
}

async function closeOpenMembership(tx: TransactionClient, membershipId: string, actorUserId: string | null, endReason: string) {
  await tx.batchMembership.update({
    where: { id: membershipId },
    data: { endAt: new Date(), status: BatchMembershipStatus.ENDED, openEnrollmentId: null, endedByUserId: actorUserId, endReason },
  });
}

/** Closes the open membership of an enrollment, if any (used when the enrollment is inactivated). */
export async function closeMembershipForEnrollment(tx: TransactionClient, enrollmentId: string, actorUserId: string, reason: string) {
  const open = await tx.batchMembership.findUnique({ where: { openEnrollmentId: enrollmentId } });
  if (!open) return null;
  await closeOpenMembership(tx, open.id, actorUserId, reason);
  return open.id;
}

async function lockOpenMembership(tx: TransactionClient, membershipId: string) {
  const membership = await tx.batchMembership.findUnique({ where: { id: membershipId } });
  if (!membership) throw AppError.notFound('Membership not found');
  await tx.$queryRaw`SELECT id FROM enrollments WHERE id = ${membership.enrollmentId}::uuid FOR UPDATE`;
  const current = await tx.batchMembership.findUniqueOrThrow({ where: { id: membershipId } });
  if (current.endAt) throw AppError.conflict('This membership has already ended');
  return current;
}

/** Ends a membership (student leaves the batch). History is kept. */
export async function closeMember(actor: AuthContext, membershipId: string, reason: string, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    const m = await lockOpenMembership(tx, membershipId);
    await closeOpenMembership(tx, m.id, actor.userId, reason);
    await recordAudit({ actor, action: AuditAction.BATCH_MEMBER_REMOVED, entityType: 'BatchMembership', entityId: m.id, reason, metadata: { batchId: m.batchId, enrollmentId: m.enrollmentId }, meta }, tx);
    return (await membershipDtos([await tx.batchMembership.findUniqueOrThrow({ where: { id: m.id }, include: membershipInclude })]))[0]!;
  });
}

/** Moves a student: closes the current membership and opens one in the target batch, atomically. */
export async function moveMember(actor: AuthContext, membershipId: string, input: { batchId: string; reason: string }, meta: RequestMeta) {
  return translateUnique(() =>
    prisma.$transaction(async (tx) => {
      const m = await lockOpenMembership(tx, membershipId);
      if (m.batchId === input.batchId) throw AppError.badRequest('The student is already in this batch');
      const target = await assertBatchAccepting(tx, input.batchId);
      await closeOpenMembership(tx, m.id, actor.userId, `Moved to "${target.name}": ${input.reason}`);
      const created = await addMembershipInTx(tx, actor, input.batchId, { enrollmentId: m.enrollmentId, reason: input.reason }, meta, AuditAction.BATCH_MEMBER_MOVED);
      return (await membershipDtos([created]))[0]!;
    }),
  );
}

// ---------------------------------------------------------------------------
// Preferred substitutes (soft removal; never replace the primary teacher)
// ---------------------------------------------------------------------------

export async function listSubstitutes(actor: AuthContext, batchId: string) {
  const { view } = await resolveBatchAccess(actor, batchId);
  const rows = await prisma.batchSubstitute.findMany({
    where: { batchId, ...(view === 'full' ? {} : { removedAt: null }) },
    include: { teacherProfile: { include: { user: { select: { fullName: true, status: true } } } } },
    orderBy: { createdAt: 'asc' },
  });
  return rows.map((s) => ({
    id: s.id,
    teacherProfileId: s.teacherProfileId,
    fullName: s.teacherProfile.user.fullName,
    teacherStatus: s.teacherProfile.user.status,
    active: s.removedAt === null,
    addedAt: s.createdAt,
    removedAt: s.removedAt,
  }));
}

export async function addSubstitute(actor: AuthContext, batchId: string, teacherProfileId: string, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    const batch = await tx.batch.findUnique({ where: { id: batchId } });
    if (!batch) throw AppError.notFound('Batch not found');
    if (batch.status === BatchStatus.COMPLETED) throw AppError.conflict('A completed batch is read-only');
    if (batch.primaryTeacherProfileId === teacherProfileId) throw AppError.badRequest('The primary teacher cannot also be a substitute');
    await assertEligibleTeacher(tx, teacherProfileId, batch.skillId, { label: 'Substitute' });

    const existing = await tx.batchSubstitute.findUnique({ where: { batchId_teacherProfileId: { batchId, teacherProfileId } } });
    if (existing && !existing.removedAt) throw AppError.conflict('This teacher is already a preferred substitute for the batch');
    const sub = existing
      ? await tx.batchSubstitute.update({ where: { id: existing.id }, data: { removedAt: null, removedByUserId: null } })
      : await tx.batchSubstitute.create({ data: { batchId, teacherProfileId, createdByUserId: actor.userId } });
    await recordAudit({ actor, action: AuditAction.BATCH_SUBSTITUTE_ADDED, entityType: 'BatchSubstitute', entityId: sub.id, metadata: { batchId, teacherProfileId }, meta }, tx);
    return sub;
  });
}

export async function removeSubstitute(actor: AuthContext, batchId: string, substituteId: string, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    const sub = await tx.batchSubstitute.findFirst({ where: { id: substituteId, batchId } });
    if (!sub || sub.removedAt) throw AppError.notFound('Substitute not found');
    const updated = await tx.batchSubstitute.update({ where: { id: sub.id }, data: { removedAt: new Date(), removedByUserId: actor.userId } });
    await recordAudit({ actor, action: AuditAction.BATCH_SUBSTITUTE_REMOVED, entityType: 'BatchSubstitute', entityId: sub.id, metadata: { batchId, teacherProfileId: sub.teacherProfileId }, meta }, tx);
    return updated;
  });
}

/** Batch status automation (scheduler): UPCOMING→ACTIVE at start, ACTIVE→COMPLETED after end. */
export async function advanceBatchStatuses() {
  const today = schoolToday();
  const toActivate = await prisma.batch.findMany({ where: { status: BatchStatus.UPCOMING, startDate: { lte: isoToDate(today) } }, select: { id: true } });
  const toComplete = await prisma.batch.findMany({ where: { status: BatchStatus.ACTIVE, endDate: { lt: isoToDate(today) } }, select: { id: true } });
  for (const b of toActivate) {
    await prisma.$transaction((tx) => setBatchStatusInTx(tx, null, b.id, BatchStatus.ACTIVE, 'Start date reached'));
  }
  for (const b of toComplete) {
    await prisma.$transaction((tx) => setBatchStatusInTx(tx, null, b.id, BatchStatus.COMPLETED, 'End date passed'));
  }
  return { activated: toActivate.length, completed: toComplete.length };
}
