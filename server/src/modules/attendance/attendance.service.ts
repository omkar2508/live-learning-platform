import { AttendanceStatus, ClassSessionStatus, ClassSessionType, EnrollmentStatus, LedgerEntryType, PackageStatus, type Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditAction, recordAudit } from '../../common/audit/audit.service.js';
import { AppError, ErrorCode } from '../../common/errors.js';
import { pageArgs, pageMeta, type PageQuery } from '../../common/pagination.js';
import { membershipActiveAt, sessionPolicy, type SessionAccess } from '../../common/rbac/policies.js';
import { hasAnyRole, Role } from '../../common/rbac/roles.js';
import type { RequestMeta } from '../../common/request-meta.js';
import type { AuthContext } from '../../common/types.js';
import { env } from '../../config/env.js';
import { prisma, type TransactionClient } from '../../database/prisma.js';
import { utcToZoned } from '../../utils/time.js';
import { userNames } from '../enrollments/enrollments.service.js';
import { appendEntry, balanceOf, balances, completeIfExhausted, lockPackages } from '../packages/ledger.service.js';
import { packageCode, schoolToday, unitsForDuration, unusableReason, type PackagePolicySnapshot } from '../packages/package.rules.js';
import { getSetting, type AttendancePolicy } from '../settings/settings.service.js';
import { studentCode } from '../students/student.mapper.js';
import { resolveStudentAccess } from '../students/students.service.js';
import { policyOutcome, REQUIRES_STARTED, type CancellationTiming } from './attendance.rules.js';

type Db = TransactionClient | typeof prisma;

const sessionForAttendance = {
  batch: { select: { id: true, name: true, skillId: true, primaryTeacherProfileId: true, skill: { select: { name: true } } } },
  actualTeacher: { include: { user: { select: { fullName: true } } } },
} satisfies Prisma.ClassSessionInclude;
type AttendanceSession = Prisma.ClassSessionGetPayload<{ include: typeof sessionForAttendance }>;

const attendanceInclude = {
  enrollment: { include: { studentProfile: { include: { user: { select: { fullName: true } } } } } },
} satisfies Prisma.AttendanceInclude;
type AttendanceRow = Prisma.AttendanceGetPayload<{ include: typeof attendanceInclude }>;

/** The package window is in school-local calendar dates, so the session date is too. */
const sessionSchoolDate = (s: { scheduledStartAt: Date }) => utcToZoned(s.scheduledStartAt, env.SCHOOL_TIMEZONE).date;

async function lockSession(tx: TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM class_sessions WHERE id = ${id}::uuid FOR UPDATE`;
  const session = await tx.classSession.findUnique({ where: { id }, include: sessionForAttendance });
  if (!session) throw AppError.notFound('Class session not found');
  return session;
}

// ---------------------------------------------------------------------------
// Roster materialization
// ---------------------------------------------------------------------------

/** Enrollment ids expected on a session: explicit roster (make-up) or memberships active at the start. */
async function expectedEnrollmentIds(db: Db, session: { id: string; batchId: string; sessionType: ClassSessionType; scheduledStartAt: Date }) {
  if (session.sessionType === ClassSessionType.MAKE_UP) {
    return (await db.sessionRosterEntry.findMany({ where: { classSessionId: session.id }, select: { enrollmentId: true } })).map((r) => r.enrollmentId);
  }
  return (await db.batchMembership.findMany({ where: { batchId: session.batchId, ...membershipActiveAt(session.scheduledStartAt) }, select: { enrollmentId: true } })).map((m) => m.enrollmentId);
}

/**
 * Idempotently brings a session's attendance rows in line with its roster: missing rows
 * are created UNMARKED (UNIQUE(session, enrollment) + skipDuplicates), and unfinalized
 * rows for students who are no longer on the roster are removed (drafts carry no ledger
 * effect). Finalized rows are never touched.
 */
export async function materializeRosterInTx(tx: TransactionClient, session: { id: string; batchId: string; sessionType: ClassSessionType; scheduledStartAt: Date; attendanceFinalizedAt: Date | null }) {
  if (session.attendanceFinalizedAt) return { created: 0, removed: 0 };
  const expected = await expectedEnrollmentIds(tx, session);
  const created = expected.length
    ? (await tx.attendance.createMany({ data: expected.map((enrollmentId) => ({ classSessionId: session.id, enrollmentId })), skipDuplicates: true })).count
    : 0;
  const removed = (await tx.attendance.deleteMany({ where: { classSessionId: session.id, finalizedAt: null, enrollmentId: { notIn: expected } } })).count;
  return { created, removed };
}

// ---------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------

type Eligibility = { eligible: boolean; reason: string | null; package: { id: string; code: string; unitsRemaining: number; expiryDate: string | null } | null };

/** Current package eligibility for each enrollment for a session on `sessionDate` (read-only). */
async function eligibilityFor(db: Db, enrollments: { id: string; status: EnrollmentStatus }[], sessionDate: string): Promise<Map<string, Eligibility>> {
  const open = await db.package.findMany({ where: { openEnrollmentId: { in: enrollments.map((e) => e.id) } } });
  const units = await balances(db, open.map((p) => p.id));
  const today = schoolToday();
  return new Map(
    enrollments.map((e) => {
      const pkg = open.find((p) => p.enrollmentId === e.id);
      const pkgDto = pkg ? { id: pkg.id, code: packageCode(pkg.id), unitsRemaining: pkg.status === PackageStatus.ACTIVE ? units.get(pkg.id)!.remaining : 0, expiryDate: pkg.expiryDate?.toISOString().slice(0, 10) ?? null } : null;
      let reason: string | null = null;
      if (e.status !== EnrollmentStatus.ACTIVE) reason = `enrollment is ${e.status.toLowerCase()}`;
      else if (!pkg) reason = 'no active package';
      else reason = unusableReason(pkg, sessionDate, today) ?? (pkgDto!.unitsRemaining <= 0 ? 'no units remaining' : null);
      return [e.id, { eligible: reason === null, reason, package: pkgDto }];
    }),
  );
}

function toAttendanceDto(a: AttendanceRow, access: SessionAccess | 'admin', names: Map<string, string>, elig?: Eligibility) {
  const staff = access !== 'student';
  const oversight = access === 'admin' || access === 'full';
  return {
    id: a.id,
    enrollmentId: a.enrollmentId,
    studentName: a.enrollment.studentProfile.user.fullName,
    ...(oversight ? { studentProfileId: a.enrollment.studentProfileId, studentCode: studentCode(a.enrollment.studentProfileId) } : {}),
    status: a.status,
    notifiedAt: a.notifiedAt,
    cancellationReason: a.cancellationReason,
    ...(staff ? { notes: a.notes, markedBy: a.markedByUserId ? { userId: a.markedByUserId, fullName: names.get(a.markedByUserId) ?? 'Unknown' } : null, markedAt: a.markedAt } : {}),
    finalized: !!a.finalizedAt,
    finalizedAt: a.finalizedAt,
    cancellationTiming: a.cancellationTiming,
    chargeUnits: a.chargeUnits,
    version: a.version,
    ...(access === 'admin'
      ? {
          policyChargeUnits: a.policyChargeUnits,
          overrideReason: a.overrideReason,
          chargedPackage: a.chargedPackageId ? { id: a.chargedPackageId, code: packageCode(a.chargedPackageId) } : null,
          policySnapshot: a.policySnapshot,
          finalizedBy: a.finalizedByUserId ? { userId: a.finalizedByUserId, fullName: names.get(a.finalizedByUserId) ?? 'Unknown' } : null,
        }
      : {}),
    // Teachers see eligibility only; oversight roles also see remaining units and expiry.
    ...(elig && staff
      ? { eligibility: oversight ? elig : { eligible: elig.eligible, reason: elig.reason } }
      : {}),
  };
}

function sessionSummary(s: AttendanceSession) {
  const local = utcToZoned(s.scheduledStartAt, s.timezone);
  return {
    id: s.id,
    batch: { id: s.batch.id, name: s.batch.name },
    skill: s.batch.skill.name,
    sessionType: s.sessionType,
    status: s.status,
    scheduledStartAt: s.scheduledStartAt,
    scheduledEndAt: s.scheduledEndAt,
    localDate: local.date,
    localStartTime: local.time,
    timezone: s.timezone,
    durationMinutes: s.durationMinutes,
    actualTeacher: { teacherProfileId: s.actualTeacherProfileId, fullName: s.actualTeacher.user.fullName },
    attendanceFinalizedAt: s.attendanceFinalizedAt,
  };
}

const isAdmin = (actor: AuthContext) => hasAnyRole(actor.roles, Role.ADMIN);
/** Draft marking: Admin, or the teacher actually conducting the session. */
const canDraft = (actor: AuthContext, s: { actualTeacherProfileId: string }) => isAdmin(actor) || (!!actor.teacherProfileId && actor.teacherProfileId === s.actualTeacherProfileId);
const isMarkable = (s: { status: ClassSessionStatus; attendanceFinalizedAt: Date | null }) => s.status === ClassSessionStatus.SCHEDULED && !s.attendanceFinalizedAt;

// ---------------------------------------------------------------------------
// Session attendance (read + draft)
// ---------------------------------------------------------------------------

export async function getSessionAttendance(actor: AuthContext, sessionId: string) {
  const session = await prisma.classSession.findUnique({ where: { id: sessionId }, include: sessionForAttendance });
  if (!session) throw AppError.notFound('Class session not found');
  const policyAccess = await sessionPolicy.access(actor, { ...session, batch: { primaryTeacherProfileId: session.batch.primaryTeacherProfileId } });
  if (!policyAccess) throw AppError.forbidden();
  const access: SessionAccess | 'admin' = isAdmin(actor) ? 'admin' : policyAccess;

  if (access !== 'student' && isMarkable(session)) {
    await prisma.$transaction(async (tx) => {
      const locked = await lockSession(tx, sessionId);
      await materializeRosterInTx(tx, locked);
    });
  }
  const rows = await prisma.attendance.findMany({
    where: { classSessionId: sessionId, ...(access === 'student' ? { enrollment: { studentProfileId: actor.studentProfileId! } } : {}) },
    include: attendanceInclude,
    orderBy: { enrollment: { studentProfile: { user: { fullName: 'asc' } } } },
  });
  const names = await userNames(prisma, rows.flatMap((r) => [r.markedByUserId, r.finalizedByUserId]));
  const elig = access !== 'student' && !session.attendanceFinalizedAt ? await eligibilityFor(prisma, rows.map((r) => r.enrollment), sessionSchoolDate(session)) : null;
  const counts = Object.fromEntries(Object.values(AttendanceStatus).map((s) => [s, rows.filter((r) => r.status === s).length]));
  const started = session.scheduledStartAt <= new Date();
  return {
    session: sessionSummary(session),
    access,
    finalized: !!session.attendanceFinalizedAt,
    canMark: isMarkable(session) && canDraft(actor, session),
    canFinalize: isMarkable(session) && started && isAdmin(actor),
    started,
    counts,
    rows: rows.map((r) => toAttendanceDto(r, access, names, elig?.get(r.enrollmentId))),
  };
}

export interface DraftEntry {
  enrollmentId: string;
  status: AttendanceStatus;
  notifiedAt?: Date | null | undefined;
  cancellationReason?: string | null | undefined;
  notes?: string | null | undefined;
}

/**
 * Saves draft attendance (no units move). Allowed for Admin and the session's actual
 * teacher while the session is scheduled and not finalized. ATTENDED / NO_SHOW need the
 * class to have started; cancellations may be recorded in advance.
 */
export async function markAttendance(actor: AuthContext, sessionId: string, entries: DraftEntry[], meta: RequestMeta) {
  await prisma.$transaction(async (tx) => {
    const session = await lockSession(tx, sessionId);
    if (!canDraft(actor, session)) throw AppError.forbidden('Only the teacher conducting this session or an Admin can mark attendance');
    if (session.attendanceFinalizedAt) throw new AppError(409, ErrorCode.ATTENDANCE_FINALIZED, 'Attendance for this session is already finalized');
    if (session.status !== ClassSessionStatus.SCHEDULED) throw new AppError(409, ErrorCode.SESSION_NOT_FINALIZABLE, `Attendance cannot be marked for a ${session.status.toLowerCase()} session`);
    await materializeRosterInTx(tx, session);

    const now = new Date();
    const started = session.scheduledStartAt <= now;
    const rows = await tx.attendance.findMany({ where: { classSessionId: sessionId } });
    const byEnrollment = new Map(rows.map((r) => [r.enrollmentId, r]));
    const errors: { enrollmentId: string; message: string }[] = [];
    for (const e of entries) {
      if (!byEnrollment.has(e.enrollmentId)) errors.push({ enrollmentId: e.enrollmentId, message: 'Student is not on this session roster' });
      else if (REQUIRES_STARTED.includes(e.status) && !started) errors.push({ enrollmentId: e.enrollmentId, message: `${e.status === AttendanceStatus.ATTENDED ? 'Attended' : 'No Show'} can only be recorded after the class starts` });
      else if (e.notifiedAt && e.notifiedAt > now) errors.push({ enrollmentId: e.enrollmentId, message: 'Notification time cannot be in the future' });
    }
    if (errors.length) throw AppError.badRequest('Some attendance entries are invalid', errors.map((x) => ({ path: x.enrollmentId, message: x.message })));

    for (const e of entries) {
      const row = byEnrollment.get(e.enrollmentId)!;
      const cancel = e.status === AttendanceStatus.STUDENT_CANCELLED;
      await tx.attendance.update({
        where: { id: row.id },
        data: {
          status: e.status,
          // A student cancellation keeps its notification time (defaults to now when first recorded).
          notifiedAt: cancel ? (e.notifiedAt ?? row.notifiedAt ?? now) : null,
          cancellationReason: cancel || e.status === AttendanceStatus.TEACHER_CANCELLED ? (e.cancellationReason ?? row.cancellationReason) : null,
          ...(e.notes !== undefined ? { notes: e.notes } : {}),
          markedByUserId: e.status === AttendanceStatus.UNMARKED ? null : actor.userId,
          markedAt: e.status === AttendanceStatus.UNMARKED ? null : now,
        },
      });
    }
    await recordAudit(
      { actor, action: AuditAction.ATTENDANCE_MARKED, entityType: 'ClassSession', entityId: sessionId, metadata: { entries: entries.map((e) => ({ enrollmentId: e.enrollmentId, status: e.status })) }, meta },
      tx,
    );
  });
  return getSessionAttendance(actor, sessionId);
}

/** Bulk "mark all": applies one status to every still-UNMARKED student on the roster. */
export async function markAllUnmarked(actor: AuthContext, sessionId: string, status: AttendanceStatus, meta: RequestMeta) {
  const session = await prisma.classSession.findUnique({ where: { id: sessionId }, select: { id: true } });
  if (!session) throw AppError.notFound('Class session not found');
  // Materialize first (inside markAttendance's lock) by passing the current unmarked set.
  const current = await getSessionAttendance(actor, sessionId);
  const unmarked = current.rows.filter((r) => r.status === AttendanceStatus.UNMARKED).map((r) => ({ enrollmentId: r.enrollmentId, status }));
  if (unmarked.length === 0) return current;
  return markAttendance(actor, sessionId, unmarked, meta);
}

// ---------------------------------------------------------------------------
// Finalization (Admin)
// ---------------------------------------------------------------------------

export interface ChargeOverride {
  attendanceId: string;
  chargeUnits: number;
  reason: string;
}

interface PlannedRow {
  attendance: AttendanceRow;
  timing: CancellationTiming | null;
  policyChargeUnits: number;
  chargeUnits: number;
  overrideReason: string | null;
  packageId: string | null;
  fullUnits: number | null;
  error: { code: string; message: string } | null;
}

/**
 * Computes the outcome of finalizing a session (with the session and the affected package
 * rows locked). Every failing record is collected rather than stopping at the first one.
 */
async function planFinalization(tx: TransactionClient, session: AttendanceSession, overrides: ChargeOverride[]) {
  const policy: AttendancePolicy = await getSetting('attendance-policy', tx);
  const rows = await tx.attendance.findMany({ where: { classSessionId: session.id }, include: attendanceInclude, orderBy: { enrollment: { studentProfile: { user: { fullName: 'asc' } } } } });
  const overrideMap = new Map(overrides.map((o) => [o.attendanceId, o]));
  const unknownOverrides = overrides.filter((o) => !rows.some((r) => r.id === o.attendanceId));
  if (unknownOverrides.length) throw AppError.badRequest('Overrides reference records that are not on this session', unknownOverrides.map((o) => ({ path: o.attendanceId, message: 'Not on this session' })));

  // Packages: the single open package of each enrollment that may be charged. Lock, then re-read.
  const candidates = await tx.package.findMany({ where: { openEnrollmentId: { in: rows.map((r) => r.enrollmentId) } }, select: { id: true } });
  await lockPackages(tx, candidates.map((c) => c.id));
  const packages = await tx.package.findMany({ where: { id: { in: candidates.map((c) => c.id) } } });
  const remaining = new Map([...(await balances(tx, packages.map((p) => p.id)))].map(([id, b]) => [id, b.remaining]));
  const sessionDate = sessionSchoolDate(session);
  const today = schoolToday();

  const planned: PlannedRow[] = rows.map((a) => {
    const base: PlannedRow = { attendance: a, timing: null, policyChargeUnits: 0, chargeUnits: 0, overrideReason: null, packageId: null, fullUnits: null, error: null };
    if (a.status === AttendanceStatus.UNMARKED) return { ...base, error: { code: 'UNMARKED', message: 'Attendance has not been marked' } };
    const outcome = policyOutcome(a.status, a.notifiedAt, session.scheduledStartAt, policy);
    const override = overrideMap.get(a.id);
    const wantsCharge = override ? override.chargeUnits > 0 : outcome.charges;
    const row: PlannedRow = { ...base, timing: outcome.timing, overrideReason: override?.reason ?? null };

    const pkg = packages.find((p) => p.enrollmentId === a.enrollmentId && p.openEnrollmentId === a.enrollmentId);
    let fullUnits: number | null = null;
    if (pkg) {
      try {
        fullUnits = unitsForDuration(pkg.policySnapshot as unknown as PackagePolicySnapshot, session.durationMinutes);
      } catch (err) {
        if (outcome.charges || wantsCharge) return { ...row, error: { code: ErrorCode.UNSUPPORTED_DURATION, message: (err as Error).message } };
      }
    }
    row.fullUnits = fullUnits;
    row.policyChargeUnits = outcome.charges ? (fullUnits ?? 0) : 0;
    if (override && fullUnits !== null && override.chargeUnits > fullUnits) {
      return { ...row, error: { code: 'INVALID_OVERRIDE', message: `Override cannot exceed the session's ${fullUnits} unit(s)` } };
    }
    if (!wantsCharge) return { ...row, chargeUnits: 0 };

    // Charged: the enrollment must be active and its package eligible for this session date.
    if (a.enrollment.status !== EnrollmentStatus.ACTIVE) return { ...row, error: { code: ErrorCode.ENROLLMENT_INACTIVE, message: `Enrollment is ${a.enrollment.status.toLowerCase()}` } };
    if (!pkg) return { ...row, error: { code: ErrorCode.NO_ELIGIBLE_PACKAGE, message: 'No active package' } };
    const unusable = unusableReason(pkg, sessionDate, today);
    if (unusable) return { ...row, error: { code: ErrorCode.NO_ELIGIBLE_PACKAGE, message: `Package ${packageCode(pkg.id)}: ${unusable}` } };
    const units = override ? override.chargeUnits : fullUnits!;
    const left = remaining.get(pkg.id) ?? 0;
    if (left < units) return { ...row, chargeUnits: units, packageId: pkg.id, error: { code: ErrorCode.INSUFFICIENT_UNITS, message: `Package ${packageCode(pkg.id)} has ${left} unit(s) left; ${units} required` } };
    remaining.set(pkg.id, left - units);
    return { ...row, chargeUnits: units, packageId: pkg.id };
  });

  const blockers: { code: string; message: string }[] = [];
  if (session.status !== ClassSessionStatus.SCHEDULED) blockers.push({ code: ErrorCode.SESSION_NOT_FINALIZABLE, message: `The session is ${session.status.toLowerCase()}` });
  if (session.attendanceFinalizedAt) blockers.push({ code: ErrorCode.ATTENDANCE_FINALIZED, message: 'Attendance is already finalized' });
  if (session.scheduledStartAt > new Date()) blockers.push({ code: ErrorCode.SESSION_NOT_FINALIZABLE, message: 'The session has not started yet' });
  return { policy, planned, blockers, remaining, packages };
}

function planDto(session: AttendanceSession, plan: Awaited<ReturnType<typeof planFinalization>>) {
  const errors = plan.planned.filter((p) => p.error);
  return {
    session: sessionSummary(session),
    canFinalize: plan.blockers.length === 0 && errors.length === 0,
    blockers: plan.blockers,
    policy: plan.policy,
    totalUnits: plan.planned.reduce((acc, p) => acc + (p.error ? 0 : p.chargeUnits), 0),
    rows: plan.planned.map((p) => ({
      attendanceId: p.attendance.id,
      enrollmentId: p.attendance.enrollmentId,
      studentName: p.attendance.enrollment.studentProfile.user.fullName,
      status: p.attendance.status,
      cancellationTiming: p.timing,
      policyChargeUnits: p.policyChargeUnits,
      chargeUnits: p.chargeUnits,
      overridden: p.overrideReason !== null,
      overrideReason: p.overrideReason,
      package: p.packageId ? { id: p.packageId, code: packageCode(p.packageId), unitsRemainingAfter: plan.remaining.get(p.packageId) ?? null } : null,
      error: p.error,
    })),
  };
}

/** Read-only preview shown on the confirmation screen (nothing is written except roster sync). */
export async function finalizationPreview(actor: AuthContext, sessionId: string, overrides: ChargeOverride[] = []) {
  return prisma.$transaction(async (tx) => {
    const session = await lockSession(tx, sessionId);
    if (isMarkable(session)) await materializeRosterInTx(tx, session);
    return planDto(session, await planFinalization(tx, session, overrides));
  });
}

/**
 * Atomic, all-or-nothing finalization: re-validates every record with the session and
 * package rows locked, writes one CONSUMPTION per charged record (idempotency key
 * consumption:<attendance>:v0), completes exhausted packages and marks the session
 * COMPLETED. Any failing record aborts the whole transaction and is reported.
 */
export async function finalizeSession(actor: AuthContext, sessionId: string, overrides: ChargeOverride[], meta: RequestMeta) {
  await prisma.$transaction(
    async (tx) => {
      const session = await lockSession(tx, sessionId);
      if (session.attendanceFinalizedAt) throw new AppError(409, ErrorCode.ATTENDANCE_FINALIZED, 'Attendance for this session is already finalized');
      if (session.status !== ClassSessionStatus.SCHEDULED) throw new AppError(409, ErrorCode.SESSION_NOT_FINALIZABLE, `A ${session.status.toLowerCase()} session cannot be finalized`);
      if (session.scheduledStartAt > new Date()) throw new AppError(409, ErrorCode.SESSION_NOT_FINALIZABLE, 'A session cannot be finalized before it starts');
      await materializeRosterInTx(tx, session);
      const plan = await planFinalization(tx, session, overrides);
      const failures = plan.planned.filter((p) => p.error);
      if (failures.length) {
        throw new AppError(
          422,
          ErrorCode.FINALIZATION_FAILED,
          `Finalization failed for ${failures.length} record(s); nothing was saved`,
          failures.map((f) => ({ attendanceId: f.attendance.id, enrollmentId: f.attendance.enrollmentId, studentName: f.attendance.enrollment.studentProfile.user.fullName, code: f.error!.code, message: f.error!.message })),
        );
      }

      const now = new Date();
      const touched = new Set<string>();
      for (const p of plan.planned) {
        await tx.attendance.update({
          where: { id: p.attendance.id },
          data: {
            policySnapshot: { attendancePolicy: plan.policy, durationMinutes: session.durationMinutes, sessionUnits: p.fullUnits } as unknown as Prisma.InputJsonValue,
            cancellationTiming: p.timing,
            policyChargeUnits: p.policyChargeUnits,
            overrideReason: p.overrideReason,
            chargeUnits: p.chargeUnits,
            chargedPackageId: p.chargeUnits > 0 ? p.packageId : null,
            finalizedAt: now,
            finalizedByUserId: actor.userId,
          },
        });
        if (p.chargeUnits > 0) {
          await appendEntry(tx, {
            packageId: p.packageId!,
            entryType: LedgerEntryType.CONSUMPTION,
            unitsDelta: -p.chargeUnits,
            reason: `Class ${sessionSchoolDate(session)} (${session.batch.name}): ${p.attendance.status.toLowerCase().replace('_', ' ')}`,
            idempotencyKey: `consumption:${p.attendance.id}:v0`,
            attendanceId: p.attendance.id,
            createdByUserId: actor.userId,
          });
          touched.add(p.packageId!);
        }
      }
      for (const pkgId of [...touched].sort()) await completeIfExhausted(tx, pkgId, actor.userId);

      await tx.classSession.update({
        where: { id: sessionId },
        data: { status: ClassSessionStatus.COMPLETED, attendanceFinalizedAt: now, attendanceFinalizedByUserId: actor.userId, statusChangedAt: now, statusChangedByUserId: actor.userId },
      });
      await recordAudit(
        {
          actor,
          action: AuditAction.ATTENDANCE_FINALIZED,
          entityType: 'ClassSession',
          entityId: sessionId,
          metadata: {
            records: plan.planned.length,
            unitsConsumed: plan.planned.reduce((acc, p) => acc + p.chargeUnits, 0),
            overrides: plan.planned.filter((p) => p.overrideReason).map((p) => ({ attendanceId: p.attendance.id, chargeUnits: p.chargeUnits, policyChargeUnits: p.policyChargeUnits, reason: p.overrideReason })),
          },
          meta,
        },
        tx,
      );
    },
    { timeout: 30_000 },
  );
  return getSessionAttendance(actor, sessionId);
}

/**
 * Module 5 hook: cancelling a session finalizes every record as TEACHER_CANCELLED with 0
 * units, so a cancelled session can never be finalized (or charged) later.
 */
export async function finalizeCancelledSessionInTx(tx: TransactionClient, session: { id: string; batchId: string; sessionType: ClassSessionType; scheduledStartAt: Date; attendanceFinalizedAt: Date | null }, actorUserId: string, reason: string) {
  await materializeRosterInTx(tx, session);
  const now = new Date();
  await tx.attendance.updateMany({
    where: { classSessionId: session.id, finalizedAt: null },
    data: {
      status: AttendanceStatus.TEACHER_CANCELLED,
      cancellationReason: reason,
      notifiedAt: null,
      chargeUnits: 0,
      policyChargeUnits: 0,
      chargedPackageId: null,
      policySnapshot: { sessionCancelled: true } as Prisma.InputJsonValue,
      finalizedAt: now,
      finalizedByUserId: actorUserId,
      markedByUserId: actorUserId,
      markedAt: now,
    },
  });
  return now;
}

/** Module 5 hook: a rescheduled-away session's draft attendance is discarded (the new session gets its own roster). */
export async function discardDraftsInTx(tx: TransactionClient, sessionId: string) {
  await tx.attendance.deleteMany({ where: { classSessionId: sessionId, finalizedAt: null } });
}

// ---------------------------------------------------------------------------
// Corrections (Admin)
// ---------------------------------------------------------------------------

export interface CorrectionInput {
  status: AttendanceStatus;
  notifiedAt?: Date | null | undefined;
  /** Explicit unit override (0..session units). Omit to apply the original policy snapshot. */
  chargeUnits?: number | undefined;
  reason: string;
}

class DryRun extends Error {
  constructor(public result: unknown) {
    super('dry-run');
  }
}

/**
 * Corrects a finalized record. The previous charge is REVERSED on the ORIGINAL package
 * (units are never moved to a newer package); a new charge is consumed from the original
 * package when there was one, otherwise from the enrollment's currently eligible package.
 * The policy snapshotted at finalization is reused. Every correction is an immutable row.
 */
async function runCorrection(actor: AuthContext, attendanceId: string, input: CorrectionInput, meta: RequestMeta | undefined, dryRun: boolean) {
  try {
    return await prisma.$transaction(async (tx) => {
      const head = await tx.attendance.findUnique({ where: { id: attendanceId }, select: { classSessionId: true } });
      if (!head) throw AppError.notFound('Attendance record not found');
      const session = await lockSession(tx, head.classSessionId);
      await tx.$queryRaw`SELECT id FROM attendance WHERE id = ${attendanceId}::uuid FOR UPDATE`;
      const a = await tx.attendance.findUniqueOrThrow({ where: { id: attendanceId }, include: attendanceInclude });
      if (!a.finalizedAt) throw new AppError(409, ErrorCode.ATTENDANCE_NOT_FINALIZED, 'Only finalized attendance can be corrected; edit the draft instead');
      if (input.status === AttendanceStatus.UNMARKED) throw AppError.badRequest('A finalized record cannot be set back to unmarked');
      if (session.status === ClassSessionStatus.CANCELLED && input.status !== AttendanceStatus.TEACHER_CANCELLED) {
        throw new AppError(409, ErrorCode.SESSION_NOT_FINALIZABLE, 'Records of a cancelled session stay teacher-cancelled');
      }
      if (input.notifiedAt && input.notifiedAt > new Date()) throw AppError.badRequest('Notification time cannot be in the future');

      const snapshot = (a.policySnapshot ?? {}) as { attendancePolicy?: AttendancePolicy };
      const policy = snapshot.attendancePolicy ?? (await getSetting('attendance-policy', tx));
      const notifiedAt = input.status === AttendanceStatus.STUDENT_CANCELLED ? (input.notifiedAt !== undefined ? input.notifiedAt : a.notifiedAt) : null;
      const outcome = policyOutcome(input.status, notifiedAt, session.scheduledStartAt, policy);
      const previousUnits = a.chargeUnits ?? 0;
      const previousPackageId = a.chargedPackageId;

      // Target package for a new charge: the original package if there was one, else the currently eligible one.
      const wantsCharge = input.chargeUnits !== undefined ? input.chargeUnits > 0 : outcome.charges;
      let targetId: string | null = previousPackageId;
      if (!targetId && wantsCharge) {
        const open = await tx.package.findUnique({ where: { openEnrollmentId: a.enrollmentId } });
        if (!open) throw new AppError(409, ErrorCode.NO_ELIGIBLE_PACKAGE, 'The student has no active package to charge');
        targetId = open.id;
      }
      const lockIds = [previousPackageId, targetId].filter((x): x is string => !!x);
      await lockPackages(tx, lockIds);
      const target = targetId ? await tx.package.findUniqueOrThrow({ where: { id: targetId } }) : null;

      let fullUnits = 0;
      if (target && (wantsCharge || outcome.charges)) fullUnits = unitsForDuration(target.policySnapshot as unknown as PackagePolicySnapshot, session.durationMinutes);
      if (input.chargeUnits !== undefined && input.chargeUnits > fullUnits && wantsCharge) {
        throw AppError.badRequest(`The charge cannot exceed the session's ${fullUnits} unit(s)`);
      }
      const policyChargeUnits = outcome.charges ? fullUnits : 0;
      const newUnits = wantsCharge ? (input.chargeUnits ?? fullUnits) : 0;
      if (newUnits > 0 && !previousPackageId) {
        if (a.enrollment.status !== EnrollmentStatus.ACTIVE) throw new AppError(409, ErrorCode.ENROLLMENT_INACTIVE, 'The enrollment is inactive');
        const unusable = unusableReason(target!, sessionSchoolDate(session));
        if (unusable) throw new AppError(409, ErrorCode.NO_ELIGIBLE_PACKAGE, `Package ${packageCode(target!.id)}: ${unusable}`);
      }
      const newPackageId = newUnits > 0 ? targetId : null;
      if (input.status === a.status && newUnits === previousUnits && (notifiedAt?.getTime() ?? null) === (a.notifiedAt?.getTime() ?? null)) {
        throw AppError.badRequest('The correction does not change anything');
      }

      const correctionId = randomUUID();
      const nextVersion = a.version + 1;
      let reversalEntryId: string | null = null;
      let replacementEntryId: string | null = null;
      if (previousUnits > 0 && previousPackageId) {
        const lastConsumption = await tx.unitLedgerEntry.findFirst({
          where: { attendanceId, entryType: LedgerEntryType.CONSUMPTION, packageId: previousPackageId },
          orderBy: { createdAt: 'desc' },
        });
        const reversal = await appendEntry(tx, {
          packageId: previousPackageId,
          entryType: LedgerEntryType.REVERSAL,
          unitsDelta: previousUnits,
          reason: `Correction: ${input.reason}`,
          idempotencyKey: `reversal:${lastConsumption?.id ?? `${attendanceId}:v${a.version}`}`,
          referenceEntryId: lastConsumption?.id ?? null,
          attendanceId,
          correctionId,
          createdByUserId: actor.userId,
        });
        reversalEntryId = reversal.id;
      }
      if (newUnits > 0) {
        const replacement = await appendEntry(tx, {
          packageId: newPackageId!,
          entryType: LedgerEntryType.CONSUMPTION,
          unitsDelta: -newUnits,
          reason: `Corrected charge: ${input.reason}`,
          idempotencyKey: `consumption:${attendanceId}:v${nextVersion}`,
          attendanceId,
          correctionId,
          createdByUserId: actor.userId,
        });
        replacementEntryId = replacement.id;
      }

      // Package status follows its balance: exhausted → COMPLETED; a COMPLETED package that
      // regained units is reopened only if still within its window and the slot is free.
      const statusEffects: { packageId: string; effect: string }[] = [];
      for (const pkgId of [...new Set(lockIds)].sort()) {
        const pkg = await tx.package.findUniqueOrThrow({ where: { id: pkgId } });
        const bal = await balanceOf(tx, pkgId);
        if (pkg.status === PackageStatus.ACTIVE && bal === 0) {
          await completeIfExhausted(tx, pkgId, actor.userId);
          statusEffects.push({ packageId: pkgId, effect: 'completed' });
        } else if (pkg.status === PackageStatus.COMPLETED && bal > 0) {
          const withinWindow = !!pkg.expiryDate && pkg.expiryDate.toISOString().slice(0, 10) >= schoolToday();
          const slotTaken = await tx.package.findUnique({ where: { openEnrollmentId: pkg.enrollmentId } });
          if (withinWindow && !slotTaken) {
            await tx.package.update({ where: { id: pkgId }, data: { status: PackageStatus.ACTIVE, completedAt: null, openEnrollmentId: pkg.enrollmentId } });
            await recordAudit({ actor, action: AuditAction.PACKAGE_REOPENED, entityType: 'Package', entityId: pkgId, reason: input.reason, metadata: { attendanceId, correctionId, balance: bal } }, tx);
            statusEffects.push({ packageId: pkgId, effect: 'reopened' });
          } else {
            statusEffects.push({ packageId: pkgId, effect: `remains completed with ${bal} unit(s) restored` });
          }
        }
      }

      await tx.attendance.update({
        where: { id: attendanceId },
        data: {
          status: input.status,
          notifiedAt,
          cancellationTiming: outcome.timing,
          policyChargeUnits,
          overrideReason: input.chargeUnits !== undefined && input.chargeUnits !== policyChargeUnits ? input.reason : null,
          chargeUnits: newUnits,
          chargedPackageId: newPackageId,
          version: nextVersion,
        },
      });
      await tx.attendanceCorrection.create({
        data: {
          id: correctionId,
          attendanceId,
          previousStatus: a.status,
          newStatus: input.status,
          previousChargeUnits: previousUnits,
          newChargeUnits: newUnits,
          previousPackageId,
          newPackageId,
          reversalEntryId,
          replacementEntryId,
          previousSnapshot: {
            status: a.status,
            notifiedAt: a.notifiedAt,
            cancellationTiming: a.cancellationTiming,
            policyChargeUnits: a.policyChargeUnits,
            overrideReason: a.overrideReason,
            chargeUnits: a.chargeUnits,
            chargedPackageId: a.chargedPackageId,
            policySnapshot: a.policySnapshot,
            version: a.version,
          } as unknown as Prisma.InputJsonValue,
          reason: input.reason,
          correctedByUserId: actor.userId,
        },
      });
      const result = {
        attendanceId,
        correctionId,
        previous: { status: a.status, chargeUnits: previousUnits, packageId: previousPackageId },
        next: { status: input.status, chargeUnits: newUnits, packageId: newPackageId, cancellationTiming: outcome.timing, policyChargeUnits },
        ledger: { reversalUnits: previousUnits > 0 ? previousUnits : 0, replacementUnits: newUnits },
        packageEffects: statusEffects,
      };
      if (dryRun) throw new DryRun(result);
      await recordAudit(
        { actor, action: AuditAction.ATTENDANCE_CORRECTED, entityType: 'Attendance', entityId: attendanceId, reason: input.reason, metadata: { correctionId, previous: result.previous, next: result.next }, meta },
        tx,
      );
      return result;
    });
  } catch (err) {
    if (err instanceof DryRun) return err.result as Record<string, unknown>;
    throw err;
  }
}

export const correctionPreview = (actor: AuthContext, id: string, input: CorrectionInput) => runCorrection(actor, id, input, undefined, true);
export const correctAttendance = (actor: AuthContext, id: string, input: CorrectionInput, meta: RequestMeta) => runCorrection(actor, id, input, meta, false);

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

/** Attendance rows visible to the actor (Admin/Main Teacher: all; teachers: sessions they teach; students: own). */
function attendanceScope(actor: AuthContext): Prisma.AttendanceWhereInput {
  if (hasAnyRole(actor.roles, Role.ADMIN, Role.MAIN_TEACHER)) return {};
  const or: Prisma.AttendanceWhereInput[] = [];
  if (actor.teacherProfileId) {
    or.push({ classSession: { actualTeacherProfileId: actor.teacherProfileId } });
    or.push({ classSession: { batch: { primaryTeacherProfileId: actor.teacherProfileId } } });
  }
  if (actor.studentProfileId) or.push({ enrollment: { studentProfileId: actor.studentProfileId } });
  return or.length ? { OR: or } : { id: { in: [] } };
}

const listInclude = {
  ...attendanceInclude,
  classSession: { include: { batch: { select: { id: true, name: true, skill: { select: { name: true } } } } } },
} satisfies Prisma.AttendanceInclude;

export async function listAttendance(
  actor: AuthContext,
  query: PageQuery & { status?: AttendanceStatus; finalized?: boolean; from?: Date; to?: Date; batchId?: string; studentProfileId?: string },
) {
  const where: Prisma.AttendanceWhereInput = {
    AND: [
      attendanceScope(actor),
      query.status ? { status: query.status } : {},
      query.finalized === undefined ? {} : query.finalized ? { finalizedAt: { not: null } } : { finalizedAt: null },
      query.batchId ? { classSession: { batchId: query.batchId } } : {},
      query.studentProfileId ? { enrollment: { studentProfileId: query.studentProfileId } } : {},
      query.from || query.to ? { classSession: { scheduledStartAt: { ...(query.from ? { gte: query.from } : {}), ...(query.to ? { lt: query.to } : {}) } } } : {},
    ],
  };
  const [total, rows] = await prisma.$transaction([
    prisma.attendance.count({ where }),
    prisma.attendance.findMany({ where, include: listInclude, orderBy: [{ classSession: { scheduledStartAt: 'desc' } }, { id: 'asc' }], ...pageArgs(query) }),
  ]);
  const names = await userNames(prisma, rows.flatMap((r) => [r.markedByUserId, r.finalizedByUserId]));
  const access = isAdmin(actor) ? 'admin' : hasAnyRole(actor.roles, Role.MAIN_TEACHER) ? 'full' : actor.teacherProfileId ? 'teacher' : 'student';
  return {
    data: rows.map((r) => ({
      ...toAttendanceDto(r, access as SessionAccess | 'admin', names),
      session: { id: r.classSessionId, scheduledStartAt: r.classSession.scheduledStartAt, timezone: r.classSession.timezone, durationMinutes: r.classSession.durationMinutes, status: r.classSession.status, batch: r.classSession.batch.name, skill: r.classSession.batch.skill.name },
    })),
    meta: pageMeta(query, total),
  };
}

/** Sessions that have started but whose attendance is not finalized (oldest first). */
export async function pendingSessions(actor: AuthContext, query: PageQuery & { overdueOnly?: boolean }) {
  const now = new Date();
  const scope: Prisma.ClassSessionWhereInput = hasAnyRole(actor.roles, Role.ADMIN, Role.MAIN_TEACHER)
    ? {}
    : actor.teacherProfileId
      ? { OR: [{ actualTeacherProfileId: actor.teacherProfileId }, { batch: { primaryTeacherProfileId: actor.teacherProfileId } }] }
      : { id: { in: [] } };
  const where: Prisma.ClassSessionWhereInput = {
    AND: [
      scope,
      { status: ClassSessionStatus.SCHEDULED, attendanceFinalizedAt: null, scheduledStartAt: { lte: now } },
      query.overdueOnly ? { scheduledEndAt: { lt: new Date(now.getTime() - env.ATTENDANCE_OVERDUE_HOURS * 3_600_000) } } : {},
    ],
  };
  const [total, rows] = await prisma.$transaction([
    prisma.classSession.count({ where }),
    prisma.classSession.findMany({ where, include: { ...sessionForAttendance, attendances: { select: { status: true } } }, orderBy: { scheduledStartAt: 'asc' }, ...pageArgs(query) }),
  ]);
  return {
    data: rows.map((s) => ({
      ...sessionSummary(s),
      overdue: s.scheduledEndAt.getTime() < now.getTime() - env.ATTENDANCE_OVERDUE_HOURS * 3_600_000,
      records: s.attendances.length,
      unmarked: s.attendances.filter((x) => x.status === AttendanceStatus.UNMARKED).length,
    })),
    meta: pageMeta(query, total),
  };
}

export async function attendanceSummary(actor: AuthContext) {
  const now = new Date();
  const overdueCutoff = new Date(now.getTime() - env.ATTENDANCE_OVERDUE_HOURS * 3_600_000);
  const scope: Prisma.ClassSessionWhereInput = hasAnyRole(actor.roles, Role.ADMIN, Role.MAIN_TEACHER)
    ? {}
    : actor.teacherProfileId
      ? { OR: [{ actualTeacherProfileId: actor.teacherProfileId }, { batch: { primaryTeacherProfileId: actor.teacherProfileId } }] }
      : { id: { in: [] } };
  const pendingWhere = { AND: [scope, { status: ClassSessionStatus.SCHEDULED, attendanceFinalizedAt: null, scheduledStartAt: { lte: now } }] };
  const since = new Date(now.getTime() - 30 * 86_400_000);
  const [pending, overdue, finalizedLast7, byStatus] = await prisma.$transaction([
    prisma.classSession.count({ where: pendingWhere }),
    prisma.classSession.count({ where: { AND: [pendingWhere, { scheduledEndAt: { lt: overdueCutoff } }] } }),
    prisma.classSession.count({ where: { AND: [scope, { attendanceFinalizedAt: { gte: new Date(now.getTime() - 7 * 86_400_000) }, status: ClassSessionStatus.COMPLETED }] } }),
    prisma.attendance.groupBy({ by: ['status'], where: { finalizedAt: { gte: since }, classSession: scope }, _count: { _all: true }, orderBy: { status: 'asc' } }),
  ]);
  return {
    pendingSessions: pending,
    overdueSessions: overdue,
    overdueAfterHours: env.ATTENDANCE_OVERDUE_HOURS,
    sessionsFinalizedLast7Days: finalizedLast7,
    finalizedLast30DaysByStatus: Object.fromEntries(Object.values(AttendanceStatus).map((s) => [s, (byStatus.find((b) => b.status === s)?._count as { _all: number } | undefined)?._all ?? 0])),
  };
}

export async function getAttendance(actor: AuthContext, id: string) {
  const row = await prisma.attendance.findFirst({ where: { AND: [{ id }, attendanceScope(actor)] }, include: listInclude });
  if (!row) throw AppError.notFound('Attendance record not found');
  const admin = isAdmin(actor);
  const access = admin ? 'admin' : hasAnyRole(actor.roles, Role.MAIN_TEACHER) ? 'full' : actor.studentProfileId && row.enrollment.studentProfileId === actor.studentProfileId && !actor.teacherProfileId ? 'student' : 'teacher';
  const corrections = admin ? await prisma.attendanceCorrection.findMany({ where: { attendanceId: id }, orderBy: { createdAt: 'asc' } }) : [];
  const ledger = admin ? await prisma.unitLedgerEntry.findMany({ where: { attendanceId: id }, orderBy: { createdAt: 'asc' } }) : [];
  const names = await userNames(prisma, [row.markedByUserId, row.finalizedByUserId, ...corrections.map((c) => c.correctedByUserId)]);
  return {
    ...toAttendanceDto(row, access as SessionAccess | 'admin', names),
    session: { id: row.classSessionId, scheduledStartAt: row.classSession.scheduledStartAt, timezone: row.classSession.timezone, durationMinutes: row.classSession.durationMinutes, status: row.classSession.status, batch: row.classSession.batch.name, skill: row.classSession.batch.skill.name },
    ...(admin
      ? {
          corrections: corrections.map((c) => ({
            id: c.id,
            previousStatus: c.previousStatus,
            newStatus: c.newStatus,
            previousChargeUnits: c.previousChargeUnits,
            newChargeUnits: c.newChargeUnits,
            previousPackage: c.previousPackageId ? { id: c.previousPackageId, code: packageCode(c.previousPackageId) } : null,
            newPackage: c.newPackageId ? { id: c.newPackageId, code: packageCode(c.newPackageId) } : null,
            reason: c.reason,
            correctedBy: { userId: c.correctedByUserId, fullName: names.get(c.correctedByUserId) ?? 'Unknown' },
            createdAt: c.createdAt,
          })),
          ledger: ledger.map((l) => ({ id: l.id, packageId: l.packageId, packageCode: packageCode(l.packageId), entryType: l.entryType, unitsDelta: l.unitsDelta, reason: l.reason, createdAt: l.createdAt })),
        }
      : {}),
  };
}

/** A student's attendance history. Sub-Teachers see only the enrollments they currently teach. */
export async function studentAttendance(actor: AuthContext, studentProfileId: string, query: PageQuery & { enrollmentId?: string }) {
  const { view } = await resolveStudentAccess(actor, studentProfileId);
  const where: Prisma.AttendanceWhereInput = {
    enrollment: {
      studentProfileId,
      ...(view === 'assigned' ? { teacherAssignments: { some: { teacherProfileId: actor.teacherProfileId!, endAt: null } } } : {}),
    },
    ...(query.enrollmentId ? { enrollmentId: query.enrollmentId } : {}),
    // Students see their finalized records plus their own upcoming/draft rows (no staff notes).
  };
  const [total, rows] = await prisma.$transaction([
    prisma.attendance.count({ where }),
    prisma.attendance.findMany({ where, include: listInclude, orderBy: [{ classSession: { scheduledStartAt: 'desc' } }], ...pageArgs(query) }),
  ]);
  const names = await userNames(prisma, rows.flatMap((r) => [r.markedByUserId, r.finalizedByUserId]));
  const access = view === 'full' ? 'admin' : view === 'staff' ? 'full' : view === 'self' ? 'student' : 'teacher';
  const finalized = rows.filter((r) => r.finalizedAt);
  return {
    data: rows.map((r) => ({
      ...toAttendanceDto(r, access as SessionAccess | 'admin', names),
      session: { id: r.classSessionId, scheduledStartAt: r.classSession.scheduledStartAt, timezone: r.classSession.timezone, durationMinutes: r.classSession.durationMinutes, status: r.classSession.status, batch: r.classSession.batch.name, skill: r.classSession.batch.skill.name },
    })),
    meta: {
      ...pageMeta(query, total),
      pageSummary: Object.fromEntries(Object.values(AttendanceStatus).filter((s) => s !== AttendanceStatus.UNMARKED).map((s) => [s, finalized.filter((r) => r.status === s).length])),
    },
  };
}

// ---------------------------------------------------------------------------
// Background jobs
// ---------------------------------------------------------------------------

/** Materializes rosters for scheduled sessions that start within the next 24 h or have already started. */
export async function materializeUpcomingRosters(now = new Date()) {
  const sessions = await prisma.classSession.findMany({
    where: { status: ClassSessionStatus.SCHEDULED, attendanceFinalizedAt: null, scheduledStartAt: { lte: new Date(now.getTime() + 24 * 3_600_000), gte: new Date(now.getTime() - 14 * 86_400_000) } },
    select: { id: true },
  });
  let created = 0;
  for (const { id } of sessions) {
    created += await prisma.$transaction(async (tx) => {
      const s = await lockSession(tx, id);
      return isMarkable(s) ? (await materializeRosterInTx(tx, s)).created : 0;
    });
  }
  return created;
}

/** Counts sessions whose attendance is overdue (never auto-finalizes, never deducts units). */
export async function detectOverdueAttendance(now = new Date()) {
  return prisma.classSession.count({
    where: { status: ClassSessionStatus.SCHEDULED, attendanceFinalizedAt: null, scheduledEndAt: { lt: new Date(now.getTime() - env.ATTENDANCE_OVERDUE_HOURS * 3_600_000) } },
  });
}
