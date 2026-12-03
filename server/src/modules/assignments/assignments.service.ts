import { EnrollmentStatus, Prisma, RecommendationStatus } from '@prisma/client';
import { AuditAction, recordAudit } from '../../common/audit/audit.service.js';
import { AppError, ErrorCode } from '../../common/errors.js';
import { pageArgs, pageMeta, type PageQuery } from '../../common/pagination.js';
import { teacherPolicy } from '../../common/rbac/policies.js';
import type { RequestMeta } from '../../common/request-meta.js';
import type { AuthContext } from '../../common/types.js';
import { prisma, type TransactionClient } from '../../database/prisma.js';
import { resolveEnrollmentAccess, userNames } from '../enrollments/enrollments.service.js';
import { studentCode } from '../students/student.mapper.js';
import { assertEligibleTeacher } from '../teachers/teacher-eligibility.js';
import type { AssignTeacherInput, RecommendTeacherInput } from '../enrollments/enrollments.schemas.js';

const assignmentInclude = {
  teacherProfile: { include: { user: { select: { fullName: true, status: true } } } },
  assignedBy: { select: { id: true, fullName: true } },
} satisfies Prisma.TeacherAssignmentInclude;

type AssignmentRow = Prisma.TeacherAssignmentGetPayload<{ include: typeof assignmentInclude }>;

function toAssignmentDto(a: AssignmentRow, names: Map<string, string>) {
  return {
    id: a.id,
    enrollmentId: a.enrollmentId,
    isCurrent: a.endAt === null,
    teacher: {
      teacherProfileId: a.teacherProfileId,
      fullName: a.teacherProfile.user.fullName,
      isMainTeacher: a.teacherProfile.isMainTeacher,
    },
    assignedBy: { userId: a.assignedBy.id, fullName: a.assignedBy.fullName },
    startAt: a.startAt,
    endAt: a.endAt,
    reason: a.reason,
    endReason: a.endReason,
    endedBy: a.endedByUserId ? { userId: a.endedByUserId, fullName: names.get(a.endedByUserId) ?? 'Unknown' } : null,
  };
}

/** Serializes assignment changes per enrollment (row lock held until the transaction ends). */
async function lockEnrollment(tx: TransactionClient, enrollmentId: string) {
  await tx.$queryRaw`SELECT id FROM enrollments WHERE id = ${enrollmentId}::uuid FOR UPDATE`;
}

/**
 * Closes the open assignment of an enrollment, if any. Closing clears openEnrollmentId,
 * which frees the unique slot for the next assignment. Returns the closed assignment id.
 */
export async function closeOpenAssignment(tx: TransactionClient, enrollmentId: string, actorUserId: string, reason: string) {
  const open = await tx.teacherAssignment.findUnique({ where: { openEnrollmentId: enrollmentId } });
  if (!open) return null;
  await tx.teacherAssignment.update({
    where: { id: open.id },
    data: { endAt: new Date(), endedByUserId: actorUserId, endReason: reason, openEnrollmentId: null },
  });
  return open.id;
}

/** A teacher may be assigned only if their account is active and they hold an active qualification for the skill. */
function assertAssignableTeacher(tx: TransactionClient, teacherProfileId: string, skillId: string) {
  return assertEligibleTeacher(tx, teacherProfileId, skillId);
}

export async function listEnrollmentAssignments(actor: AuthContext, enrollmentId: string) {
  await resolveEnrollmentAccess(actor, enrollmentId);
  const rows = await prisma.teacherAssignment.findMany({
    where: { enrollmentId },
    include: assignmentInclude,
    orderBy: [{ startAt: 'desc' }, { createdAt: 'desc' }],
  });
  const names = await userNames(prisma, rows.map((r) => r.endedByUserId));
  return rows.map((r) => toAssignmentDto(r, names));
}

export async function getCurrentAssignment(actor: AuthContext, enrollmentId: string) {
  await resolveEnrollmentAccess(actor, enrollmentId);
  const current = await prisma.teacherAssignment.findUnique({ where: { openEnrollmentId: enrollmentId }, include: assignmentInclude });
  return current ? toAssignmentDto(current, new Map()) : null;
}

/**
 * Assigns (or reassigns) a teacher to an enrollment — Admin only. In one transaction with
 * the enrollment row locked: validates the enrollment is active and the teacher is active
 * and qualified, closes the previous assignment (kept as history) and opens the new one.
 */
export async function assignTeacher(actor: AuthContext, enrollmentId: string, input: AssignTeacherInput, meta: RequestMeta) {
  try {
    return await prisma.$transaction((tx) => assignTeacherInTx(tx, actor, enrollmentId, input, meta));
  } catch (err) {
    // Backstop for the DB-level "one open assignment per enrollment" guarantee.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw AppError.conflict('The enrollment was reassigned concurrently. Refresh and try again.', ErrorCode.ALREADY_ASSIGNED);
    }
    throw err;
  }
}

/** The assignment itself, for callers that already hold a transaction (e.g. lead conversion). */
export async function assignTeacherInTx(
  tx: TransactionClient,
  actor: AuthContext,
  enrollmentId: string,
  input: AssignTeacherInput,
  meta: RequestMeta,
) {
  await lockEnrollment(tx, enrollmentId);
  const enrollment = await tx.enrollment.findUnique({
    where: { id: enrollmentId },
    include: { skill: true, studentProfile: { select: { userId: true } } },
  });
  if (!enrollment) throw AppError.notFound('Enrollment not found');
  if (enrollment.status !== EnrollmentStatus.ACTIVE) {
    throw new AppError(409, ErrorCode.ENROLLMENT_INACTIVE, 'Teachers can only be assigned to active enrollments');
  }

  const teacher = await assertAssignableTeacher(tx, input.teacherProfileId, enrollment.skillId);
  if (teacher.userId === enrollment.studentProfile.userId) {
    throw AppError.badRequest('A teacher cannot be assigned to their own enrollment');
  }

  const current = await tx.teacherAssignment.findUnique({ where: { openEnrollmentId: enrollmentId } });
  if (current?.teacherProfileId === teacher.id) {
    throw AppError.conflict(`${teacher.user.fullName} is already the assigned teacher`, ErrorCode.ALREADY_ASSIGNED);
  }

  if (input.recommendationId) {
    const rec = await tx.teacherRecommendation.findUnique({ where: { id: input.recommendationId } });
    if (!rec || rec.enrollmentId !== enrollmentId || rec.recommendedTeacherProfileId !== teacher.id) {
      throw AppError.badRequest('The recommendation does not match this enrollment and teacher');
    }
    if (rec.status !== RecommendationStatus.PENDING) throw AppError.conflict('This recommendation has already been resolved');
  }

  const previousId = await closeOpenAssignment(tx, enrollmentId, actor.userId, input.reason || 'Reassigned to another teacher');
  const created = await tx.teacherAssignment.create({
    data: {
      enrollmentId,
      teacherProfileId: teacher.id,
      assignedByUserId: actor.userId,
      reason: input.reason ?? null,
      openEnrollmentId: enrollmentId,
    },
    include: assignmentInclude,
  });

  if (input.recommendationId) {
    await tx.teacherRecommendation.update({
      where: { id: input.recommendationId },
      data: { status: RecommendationStatus.ACCEPTED, resolvedByUserId: actor.userId, resolvedAt: new Date(), assignmentId: created.id },
    });
  }

  await recordAudit(
    {
      actor,
      action: previousId ? AuditAction.TEACHER_REASSIGNED : AuditAction.TEACHER_ASSIGNED,
      entityType: 'TeacherAssignment',
      entityId: created.id,
      reason: input.reason ?? null,
      metadata: {
        enrollmentId,
        skillId: enrollment.skillId,
        teacherProfileId: teacher.id,
        previousAssignmentId: previousId,
        previousTeacherProfileId: current?.teacherProfileId ?? null,
        recommendationId: input.recommendationId ?? null,
      },
      meta,
    },
    tx,
  );
  return toAssignmentDto(created, new Map());
}

export async function endAssignment(actor: AuthContext, enrollmentId: string, assignmentId: string, reason: string | undefined, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    await lockEnrollment(tx, enrollmentId);
    const assignment = await tx.teacherAssignment.findFirst({ where: { id: assignmentId, enrollmentId } });
    if (!assignment) throw AppError.notFound('Assignment not found');
    if (assignment.endAt) throw AppError.conflict('This assignment has already ended', ErrorCode.ASSIGNMENT_ALREADY_ENDED);

    const updated = await tx.teacherAssignment.update({
      where: { id: assignmentId },
      data: { endAt: new Date(), endedByUserId: actor.userId, endReason: reason ?? 'Ended by administrator', openEnrollmentId: null },
      include: assignmentInclude,
    });
    await recordAudit(
      {
        actor,
        action: AuditAction.TEACHER_ASSIGNMENT_ENDED,
        entityType: 'TeacherAssignment',
        entityId: assignmentId,
        reason: reason ?? null,
        metadata: { enrollmentId, teacherProfileId: assignment.teacherProfileId },
        meta,
      },
      tx,
    );
    return toAssignmentDto(updated, await userNames(tx, [actor.userId]));
  });
}

/** A teacher's current students (status=current) or full assignment history. */
export async function listTeacherAssignments(
  actor: AuthContext,
  teacherProfileId: string,
  query: PageQuery & { status: 'current' | 'ended' | 'all' },
) {
  if (!teacherPolicy.canView(actor, teacherProfileId)) throw AppError.forbidden();
  const teacher = await prisma.teacherProfile.findUnique({ where: { id: teacherProfileId }, select: { id: true } });
  if (!teacher) throw AppError.notFound('Teacher not found');

  const where: Prisma.TeacherAssignmentWhereInput = {
    teacherProfileId,
    ...(query.status === 'current' ? { endAt: null } : query.status === 'ended' ? { endAt: { not: null } } : {}),
  };
  const [total, rows] = await prisma.$transaction([
    prisma.teacherAssignment.count({ where }),
    prisma.teacherAssignment.findMany({
      where,
      include: {
        ...assignmentInclude,
        enrollment: { include: { skill: { select: { id: true, name: true } }, studentProfile: { include: { user: { select: { fullName: true, phone: true } } } } } },
      },
      orderBy: [{ endAt: { sort: 'desc', nulls: 'first' } }, { startAt: 'desc' }],
      ...pageArgs(query),
    }),
  ]);
  const names = await userNames(prisma, rows.map((r) => r.endedByUserId));
  return {
    data: rows.map((r) => ({
      ...toAssignmentDto(r, names),
      enrollmentStatus: r.enrollment.status,
      skill: r.enrollment.skill,
      student: {
        id: r.enrollment.studentProfile.id,
        code: studentCode(r.enrollment.studentProfile.id),
        fullName: r.enrollment.studentProfile.user.fullName,
        phone: r.enrollment.studentProfile.user.phone,
      },
    })),
    meta: pageMeta(query, total),
  };
}

// ---------------------------------------------------------------------------
// Recommendations — kept separate from assignments; never change them on their own.
// ---------------------------------------------------------------------------

async function toRecommendationDtos(rows: Prisma.TeacherRecommendationGetPayload<{ include: { recommendedTeacher: { include: { user: { select: { fullName: true } } } }; recommendedBy: { select: { id: true; fullName: true } } } }>[]) {
  const names = await userNames(prisma, rows.map((r) => r.resolvedByUserId));
  return rows.map((r) => ({
    id: r.id,
    enrollmentId: r.enrollmentId,
    teacher: { teacherProfileId: r.recommendedTeacherProfileId, fullName: r.recommendedTeacher.user.fullName },
    recommendedBy: { userId: r.recommendedBy.id, fullName: r.recommendedBy.fullName },
    reason: r.reason,
    status: r.status,
    resolvedBy: r.resolvedByUserId ? { userId: r.resolvedByUserId, fullName: names.get(r.resolvedByUserId) ?? 'Unknown' } : null,
    resolvedAt: r.resolvedAt,
    resolutionNote: r.resolutionNote,
    assignmentId: r.assignmentId,
    createdAt: r.createdAt,
  }));
}

const recommendationInclude = {
  recommendedTeacher: { include: { user: { select: { fullName: true } } } },
  recommendedBy: { select: { id: true, fullName: true } },
} satisfies Prisma.TeacherRecommendationInclude;

export async function listRecommendations(enrollmentId: string) {
  const enrollment = await prisma.enrollment.findUnique({ where: { id: enrollmentId }, select: { id: true } });
  if (!enrollment) throw AppError.notFound('Enrollment not found');
  const rows = await prisma.teacherRecommendation.findMany({
    where: { enrollmentId },
    include: recommendationInclude,
    orderBy: { createdAt: 'desc' },
  });
  return toRecommendationDtos(rows);
}

/** Main Teacher recommends a qualified, active teacher. The actual assignment is untouched. */
export async function recommendTeacher(actor: AuthContext, enrollmentId: string, input: RecommendTeacherInput, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    const enrollment = await tx.enrollment.findUnique({ where: { id: enrollmentId } });
    if (!enrollment) throw AppError.notFound('Enrollment not found');
    if (enrollment.status !== EnrollmentStatus.ACTIVE) {
      throw new AppError(409, ErrorCode.ENROLLMENT_INACTIVE, 'Recommendations can only be made for active enrollments');
    }
    await assertAssignableTeacher(tx, input.teacherProfileId, enrollment.skillId);

    const rec = await tx.teacherRecommendation.create({
      data: {
        enrollmentId,
        recommendedTeacherProfileId: input.teacherProfileId,
        recommendedByUserId: actor.userId,
        reason: input.reason ?? null,
      },
      include: recommendationInclude,
    });
    await recordAudit(
      {
        actor,
        action: AuditAction.RECOMMENDATION_CREATED,
        entityType: 'TeacherRecommendation',
        entityId: rec.id,
        reason: input.reason ?? null,
        metadata: { enrollmentId, teacherProfileId: input.teacherProfileId },
        meta,
      },
      tx,
    );
    const [dto] = await toRecommendationDtos([rec]);
    return dto!;
  });
}

export async function dismissRecommendation(actor: AuthContext, enrollmentId: string, recommendationId: string, note: string | undefined, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    const rec = await tx.teacherRecommendation.findFirst({ where: { id: recommendationId, enrollmentId } });
    if (!rec) throw AppError.notFound('Recommendation not found');
    if (rec.status !== RecommendationStatus.PENDING) throw AppError.conflict('This recommendation has already been resolved');
    const updated = await tx.teacherRecommendation.update({
      where: { id: recommendationId },
      data: { status: RecommendationStatus.DISMISSED, resolvedByUserId: actor.userId, resolvedAt: new Date(), resolutionNote: note ?? null },
      include: recommendationInclude,
    });
    await recordAudit(
      { actor, action: AuditAction.RECOMMENDATION_DISMISSED, entityType: 'TeacherRecommendation', entityId: recommendationId, reason: note ?? null, metadata: { enrollmentId }, meta },
      tx,
    );
    const [dto] = await toRecommendationDtos([updated]);
    return dto!;
  });
}
