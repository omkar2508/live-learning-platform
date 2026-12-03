import { BatchStatus, ClassSessionStatus, ClassSessionType, EnrollmentStatus, type Prisma } from '@prisma/client';
import { AuditAction, recordAudit } from '../../common/audit/audit.service.js';
import { AppError, ErrorCode } from '../../common/errors.js';
import { pageArgs, pageMeta } from '../../common/pagination.js';
import { membershipActiveAt, sessionPolicy, type SessionAccess } from '../../common/rbac/policies.js';
import type { RequestMeta } from '../../common/request-meta.js';
import type { AuthContext } from '../../common/types.js';
import { env } from '../../config/env.js';
import { prisma, type TransactionClient } from '../../database/prisma.js';
import { dateToIso, utcToZoned, zonedTimeToUtc } from '../../utils/time.js';
import { userNames } from '../enrollments/enrollments.service.js';
import { studentCode } from '../students/student.mapper.js';
import { assertEligibleTeacher } from '../teachers/teacher-eligibility.js';
import { discardDraftsInTx, finalizeCancelledSessionInTx } from '../attendance/attendance.service.js';
import type { ListSessionsQuery, MakeUpInput, MeetingInput, RescheduleInput } from './scheduling.schemas.js';

const teacherName = { include: { user: { select: { fullName: true } } } } as const;

const sessionInclude = {
  batch: { include: { skill: { select: { id: true, name: true } }, primaryTeacher: teacherName } },
  scheduledTeacher: teacherName,
  actualTeacher: teacherName,
  _count: { select: { rosterEntries: true } },
} satisfies Prisma.ClassSessionInclude;

type SessionRow = Prisma.ClassSessionGetPayload<{ include: typeof sessionInclude }>;

/** Number of students per session: explicit roster (make-up) or memberships active at the start. */
async function studentCounts(rows: SessionRow[]) {
  const regularBatchIds = [...new Set(rows.filter((r) => r.sessionType === ClassSessionType.REGULAR).map((r) => r.batchId))];
  const memberships = regularBatchIds.length
    ? await prisma.batchMembership.findMany({ where: { batchId: { in: regularBatchIds } }, select: { batchId: true, startAt: true, endAt: true } })
    : [];
  return new Map(
    rows.map((r) => [
      r.id,
      r.sessionType === ClassSessionType.MAKE_UP
        ? r._count.rosterEntries
        : memberships.filter((m) => m.batchId === r.batchId && m.startAt <= r.scheduledStartAt && (!m.endAt || m.endAt > r.scheduledStartAt)).length,
    ]),
  );
}

function toSessionDto(s: SessionRow, studentCount: number, canSeeMeeting: boolean) {
  const local = utcToZoned(s.scheduledStartAt, s.timezone);
  return {
    id: s.id,
    batch: { id: s.batch.id, name: s.batch.name, status: s.batch.status },
    skill: s.batch.skill,
    sessionType: s.sessionType,
    status: s.status,
    scheduledStartAt: s.scheduledStartAt,
    scheduledEndAt: s.scheduledEndAt,
    localDate: local.date,
    localStartTime: local.time,
    timezone: s.timezone,
    durationMinutes: s.durationMinutes,
    primaryTeacher: { teacherProfileId: s.batch.primaryTeacherProfileId, fullName: s.batch.primaryTeacher.user.fullName },
    scheduledTeacher: { teacherProfileId: s.scheduledTeacherProfileId, fullName: s.scheduledTeacher.user.fullName },
    actualTeacher: { teacherProfileId: s.actualTeacherProfileId, fullName: s.actualTeacher.user.fullName },
    isSubstituted: s.actualTeacherProfileId !== s.scheduledTeacherProfileId,
    studentCount,
    originalSessionId: s.originalSessionId,
    statusReason: s.statusReason,
    hasMeetingLink: !!s.meetingUrl,
    // The URL itself is only for staff; students get it via the authorized Join action.
    ...(canSeeMeeting ? { meetingProvider: s.meetingProvider, meetingUrl: s.meetingUrl } : {}),
  };
}

const staffAccess = (a: SessionAccess) => a === 'full' || a === 'teacher' || a === 'substitute';

async function loadAccessibleSession(actor: AuthContext, id: string) {
  const session = await prisma.classSession.findUnique({ where: { id }, include: sessionInclude });
  if (!session) throw AppError.notFound('Class session not found');
  const access = await sessionPolicy.access(actor, session);
  if (!access) throw AppError.forbidden();
  return { session, access };
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export async function listSessions(actor: AuthContext, query: ListSessionsQuery) {
  const where: Prisma.ClassSessionWhereInput = {
    AND: [
      await sessionPolicy.listScope(actor),
      { scheduledStartAt: { gte: query.from, lt: query.to } },
      query.batchId ? { batchId: query.batchId } : {},
      query.skillId ? { batch: { skillId: query.skillId } } : {},
      query.teacherProfileId ? { OR: [{ actualTeacherProfileId: query.teacherProfileId }, { scheduledTeacherProfileId: query.teacherProfileId }] } : {},
      query.status ? { status: query.status } : {},
      query.sessionType ? { sessionType: query.sessionType } : {},
    ],
  };
  const [total, rows] = await prisma.$transaction([
    prisma.classSession.count({ where }),
    prisma.classSession.findMany({ where, include: sessionInclude, orderBy: { scheduledStartAt: 'asc' }, ...pageArgs(query) }),
  ]);
  const counts = await studentCounts(rows);
  const oversight = actor.roles.includes('ADMIN') || actor.roles.includes('MAIN_TEACHER');
  const canSeeMeeting = (r: SessionRow) =>
    oversight || (!!actor.teacherProfileId && (r.actualTeacherProfileId === actor.teacherProfileId || r.batch.primaryTeacherProfileId === actor.teacherProfileId));
  return {
    data: rows.map((r) => toSessionDto(r, counts.get(r.id) ?? 0, canSeeMeeting(r))),
    meta: pageMeta(query, total),
  };
}

/** Roster of a session. Make-ups use their explicit roster; regular sessions use memberships active at the start. */
async function rosterFor(session: SessionRow) {
  const enrollmentIds =
    session.sessionType === ClassSessionType.MAKE_UP
      ? (await prisma.sessionRosterEntry.findMany({ where: { classSessionId: session.id }, select: { enrollmentId: true } })).map((e) => e.enrollmentId)
      : (await prisma.batchMembership.findMany({ where: { batchId: session.batchId, ...membershipActiveAt(session.scheduledStartAt) }, select: { enrollmentId: true } })).map((m) => m.enrollmentId);
  return prisma.enrollment.findMany({
    where: { id: { in: enrollmentIds } },
    include: { skill: { select: { name: true } }, studentProfile: { include: { user: { select: { fullName: true, phone: true } } } } },
    orderBy: { studentProfile: { user: { fullName: 'asc' } } },
  });
}

/**
 * Session detail. What is returned depends on the access level:
 *  - full: roster with contact, meeting info, teacher history, preferred substitutes
 *  - teacher (primary) / substitute: roster names + skill only, meeting info, history
 *  - student: the session itself (no roster, no meeting URL — use Join)
 */
export async function getSession(actor: AuthContext, id: string) {
  const { session, access } = await loadAccessibleSession(actor, id);
  const counts = await studentCounts([session]);
  const dto = toSessionDto(session, counts.get(session.id) ?? 0, staffAccess(access));
  // Note: `{ id: undefined }` would match every row in Prisma, so only add the clause when set.
  const chain = await prisma.classSession.findMany({
    where: { OR: [...(session.originalSessionId ? [{ id: session.originalSessionId }] : []), { originalSessionId: session.id }] },
    select: { id: true, scheduledStartAt: true, status: true, timezone: true },
  });
  const related = chain.filter((c) => c.id !== session.id).map((c) => ({ ...c, relation: c.id === session.originalSessionId ? 'original' : 'rescheduledTo' }));
  if (access === 'student') return { ...dto, access, related };

  const roster = await rosterFor(session);
  const changes = await prisma.sessionTeacherChange.findMany({ where: { classSessionId: id }, orderBy: { createdAt: 'asc' } });
  const teacherIds = [...new Set(changes.flatMap((c) => [c.fromTeacherProfileId, c.toTeacherProfileId]))];
  const teachers = await prisma.teacherProfile.findMany({ where: { id: { in: teacherIds } }, include: { user: { select: { fullName: true } } } });
  const tName = new Map(teachers.map((t) => [t.id, t.user.fullName]));
  const names = await userNames(prisma, [...changes.map((c) => c.changedByUserId), session.statusChangedByUserId]);

  return {
    ...dto,
    access,
    related,
    statusChangedBy: session.statusChangedByUserId ? { userId: session.statusChangedByUserId, fullName: names.get(session.statusChangedByUserId) ?? 'Unknown' } : null,
    statusChangedAt: session.statusChangedAt,
    roster: roster.map((e) => ({
      enrollmentId: e.id,
      studentName: e.studentProfile.user.fullName,
      skill: e.skill.name,
      enrollmentStatus: e.status,
      ...(access === 'full' ? { studentProfileId: e.studentProfileId, studentCode: studentCode(e.studentProfileId), phone: e.studentProfile.user.phone } : {}),
    })),
    teacherHistory: changes.map((c) => ({
      id: c.id,
      from: { teacherProfileId: c.fromTeacherProfileId, fullName: tName.get(c.fromTeacherProfileId) ?? 'Unknown' },
      to: { teacherProfileId: c.toTeacherProfileId, fullName: tName.get(c.toTeacherProfileId) ?? 'Unknown' },
      reason: c.reason,
      changedBy: { userId: c.changedByUserId, fullName: names.get(c.changedByUserId) ?? 'Unknown' },
      createdAt: c.createdAt,
    })),
  };
}

/**
 * Join Class: returns the meeting link only to someone authorized for this session, only
 * while it is scheduled and within the join window (Admin may open it any time).
 */
export async function joinSession(actor: AuthContext, id: string) {
  const { session, access } = await loadAccessibleSession(actor, id);
  if (session.status !== ClassSessionStatus.SCHEDULED) throw new AppError(409, ErrorCode.JOIN_NOT_AVAILABLE, 'This class is not scheduled');
  if (!session.meetingUrl) throw new AppError(409, ErrorCode.JOIN_NOT_AVAILABLE, 'No meeting link has been added for this class yet');
  const now = Date.now();
  const opens = session.scheduledStartAt.getTime() - env.JOIN_WINDOW_MINUTES * 60_000;
  if (!actor.roles.includes('ADMIN') && (now < opens || now > session.scheduledEndAt.getTime())) {
    throw new AppError(409, ErrorCode.JOIN_NOT_AVAILABLE, `Joining opens ${env.JOIN_WINDOW_MINUTES} minutes before the class starts`, { opensAt: new Date(opens) });
  }
  return { meetingProvider: session.meetingProvider, meetingUrl: session.meetingUrl, access };
}

// ---------------------------------------------------------------------------
// Admin operations
// ---------------------------------------------------------------------------

async function lockScheduledSession(tx: TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM class_sessions WHERE id = ${id}::uuid FOR UPDATE`;
  const session = await tx.classSession.findUnique({ where: { id }, include: { batch: true } });
  if (!session) throw AppError.notFound('Class session not found');
  if (session.status !== ClassSessionStatus.SCHEDULED) {
    throw new AppError(409, ErrorCode.SESSION_NOT_SCHEDULED, `A ${session.status.toLowerCase()} session cannot be changed`);
  }
  return session;
}

async function reload(tx: TransactionClient, id: string) {
  const row = await tx.classSession.findUniqueOrThrow({ where: { id }, include: sessionInclude });
  return toSessionDto(row, (await studentCounts([row])).get(id) ?? 0, true);
}

/** Validates a new session start: future, inside the batch's date range (in the session's zone). */
function resolveStart(input: { date: string; startTime: string; timezone?: string | undefined }, batch: { startDate: Date; endDate: Date }) {
  const timezone = input.timezone ?? env.SCHOOL_TIMEZONE;
  const start = zonedTimeToUtc(input.date, input.startTime, timezone);
  if (start <= new Date()) throw AppError.badRequest('The session must start in the future');
  if (input.date < dateToIso(batch.startDate) || input.date > dateToIso(batch.endDate)) {
    throw new AppError(400, ErrorCode.OUTSIDE_BATCH_RANGE, 'The session must fall within the batch dates');
  }
  return { start, timezone };
}

/**
 * Assigns the teacher who will actually conduct this session. The scheduled teacher and
 * the batch's primary teacher stay unchanged; every change is kept in history.
 */
export async function assignSubstitute(actor: AuthContext, id: string, input: { teacherProfileId: string; reason?: string | undefined }, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    const session = await lockScheduledSession(tx, id);
    if (session.actualTeacherProfileId === input.teacherProfileId) throw AppError.conflict('This teacher is already conducting the session');
    await assertEligibleTeacher(tx, input.teacherProfileId, session.batch.skillId, { label: 'Substitute' });
    await tx.classSession.update({ where: { id }, data: { actualTeacherProfileId: input.teacherProfileId } });
    await tx.sessionTeacherChange.create({
      data: { classSessionId: id, fromTeacherProfileId: session.actualTeacherProfileId, toTeacherProfileId: input.teacherProfileId, reason: input.reason ?? null, changedByUserId: actor.userId },
    });
    await recordAudit(
      {
        actor,
        action: AuditAction.SESSION_SUBSTITUTE_ASSIGNED,
        entityType: 'ClassSession',
        entityId: id,
        reason: input.reason ?? null,
        metadata: { from: session.actualTeacherProfileId, to: input.teacherProfileId, scheduledTeacherProfileId: session.scheduledTeacherProfileId },
        meta,
      },
      tx,
    );
    return reload(tx, id);
  });
}

export async function cancelSession(actor: AuthContext, id: string, reason: string, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    const session = await lockScheduledSession(tx, id);
    // Attendance: everyone on the roster is finalized as teacher-cancelled with 0 units.
    const finalizedAt = await finalizeCancelledSessionInTx(tx, session, actor.userId, reason);
    await tx.classSession.update({
      where: { id },
      data: {
        status: ClassSessionStatus.CANCELLED,
        statusReason: reason,
        statusChangedByUserId: actor.userId,
        statusChangedAt: new Date(),
        attendanceFinalizedAt: finalizedAt,
        attendanceFinalizedByUserId: actor.userId,
      },
    });
    await recordAudit({ actor, action: AuditAction.SESSION_CANCELLED, entityType: 'ClassSession', entityId: id, reason, meta }, tx);
    return reload(tx, id);
  });
}

/**
 * Reschedules by creating a NEW session linked to the original; the original is kept with
 * status RESCHEDULED and its original date and teacher. Make-up rosters are copied.
 */
export async function rescheduleSession(actor: AuthContext, id: string, input: RescheduleInput, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    const original = await lockScheduledSession(tx, id);
    const { start, timezone } = resolveStart(input, original.batch);
    const duration = input.durationMinutes ?? original.durationMinutes;
    const teacherId = input.teacherProfileId ?? original.actualTeacherProfileId;
    if (input.teacherProfileId) await assertEligibleTeacher(tx, input.teacherProfileId, original.batch.skillId);

    const created = await tx.classSession.create({
      data: {
        batchId: original.batchId,
        batchScheduleId: null,
        sessionType: original.sessionType,
        scheduledStartAt: start,
        scheduledEndAt: new Date(start.getTime() + duration * 60_000),
        durationMinutes: duration,
        scheduledTeacherProfileId: original.scheduledTeacherProfileId,
        actualTeacherProfileId: teacherId,
        originalSessionId: original.id,
        meetingProvider: original.meetingProvider,
        meetingUrl: original.meetingUrl,
        timezone,
        createdByUserId: actor.userId,
      },
    });
    if (original.sessionType === ClassSessionType.MAKE_UP) {
      const roster = await tx.sessionRosterEntry.findMany({ where: { classSessionId: original.id } });
      await tx.sessionRosterEntry.createMany({ data: roster.map((r) => ({ classSessionId: created.id, enrollmentId: r.enrollmentId, addedByUserId: actor.userId })) });
    }
    await discardDraftsInTx(tx, original.id);
    await tx.classSession.update({
      where: { id: original.id },
      data: { status: ClassSessionStatus.RESCHEDULED, statusReason: input.reason, statusChangedByUserId: actor.userId, statusChangedAt: new Date() },
    });
    await recordAudit(
      { actor, action: AuditAction.SESSION_RESCHEDULED, entityType: 'ClassSession', entityId: original.id, reason: input.reason, metadata: { newSessionId: created.id, newStart: start }, meta },
      tx,
    );
    return { original: await reload(tx, original.id), session: await reload(tx, created.id) };
  });
}

/**
 * Creates a make-up session with an explicit roster. Every listed enrollment must be an
 * active member of this batch (or on the roster of the referenced original session).
 */
export async function createMakeUp(actor: AuthContext, batchId: string, input: MakeUpInput, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    const batch = await tx.batch.findUnique({ where: { id: batchId } });
    if (!batch) throw AppError.notFound('Batch not found');
    if (batch.status !== BatchStatus.UPCOMING && batch.status !== BatchStatus.ACTIVE) {
      throw new AppError(409, ErrorCode.BATCH_NOT_ACCEPTING, `A ${batch.status.toLowerCase()} batch cannot get new sessions`);
    }
    const { start, timezone } = resolveStart(input, batch);
    await assertEligibleTeacher(tx, input.teacherProfileId, batch.skillId);

    let original: { id: string; scheduledStartAt: Date } | null = null;
    if (input.originalSessionId) {
      original = await tx.classSession.findFirst({ where: { id: input.originalSessionId, batchId }, select: { id: true, scheduledStartAt: true } });
      if (!original) throw AppError.badRequest('The original session does not belong to this batch');
    }

    const enrollments = await tx.enrollment.findMany({ where: { id: { in: input.enrollmentIds } }, select: { id: true, status: true } });
    if (enrollments.length !== input.enrollmentIds.length) throw AppError.badRequest('One or more selected enrollments do not exist');
    if (enrollments.some((e) => e.status !== EnrollmentStatus.ACTIVE)) throw new AppError(409, ErrorCode.ENROLLMENT_INACTIVE, 'Only active enrollments can attend a make-up');
    const eligible = await tx.batchMembership.findMany({
      where: {
        batchId,
        enrollmentId: { in: input.enrollmentIds },
        OR: [{ endAt: null }, ...(original ? [membershipActiveAt(original.scheduledStartAt)] : [])],
      },
      select: { enrollmentId: true },
    });
    const eligibleIds = new Set(eligible.map((e) => e.enrollmentId));
    const outsiders = input.enrollmentIds.filter((e) => !eligibleIds.has(e));
    if (outsiders.length) throw new AppError(409, ErrorCode.SKILL_MISMATCH, 'Make-up students must be members of this batch', { enrollmentIds: outsiders });

    const session = await tx.classSession.create({
      data: {
        batchId,
        sessionType: ClassSessionType.MAKE_UP,
        scheduledStartAt: start,
        scheduledEndAt: new Date(start.getTime() + input.durationMinutes * 60_000),
        durationMinutes: input.durationMinutes,
        scheduledTeacherProfileId: input.teacherProfileId,
        actualTeacherProfileId: input.teacherProfileId,
        originalSessionId: original?.id ?? null,
        meetingProvider: input.meetingProvider ?? null,
        meetingUrl: input.meetingUrl ?? null,
        timezone,
        statusReason: input.reason ?? null,
        createdByUserId: actor.userId,
        rosterEntries: { create: input.enrollmentIds.map((enrollmentId) => ({ enrollmentId, addedByUserId: actor.userId })) },
      },
    });
    await recordAudit(
      { actor, action: AuditAction.SESSION_MAKEUP_CREATED, entityType: 'ClassSession', entityId: session.id, reason: input.reason ?? null, metadata: { batchId, roster: input.enrollmentIds, originalSessionId: original?.id ?? null }, meta },
      tx,
    );
    return reload(tx, session.id);
  });
}

export async function updateMeeting(actor: AuthContext, id: string, input: MeetingInput, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    await lockScheduledSession(tx, id);
    await tx.classSession.update({ where: { id }, data: { meetingProvider: input.meetingProvider, meetingUrl: input.meetingUrl } });
    await recordAudit({ actor, action: AuditAction.SESSION_MEETING_UPDATED, entityType: 'ClassSession', entityId: id, metadata: { provider: input.meetingProvider, cleared: input.meetingUrl === null }, meta }, tx);
    return reload(tx, id);
  });
}
