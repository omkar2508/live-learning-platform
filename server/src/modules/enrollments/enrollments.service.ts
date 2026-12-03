import { EnrollmentStatus, SkillStatus } from '@prisma/client';
import { AuditAction, recordAudit } from '../../common/audit/audit.service.js';
import { AppError, ErrorCode } from '../../common/errors.js';
import { enrollmentPolicy, type StudentView } from '../../common/rbac/policies.js';
import type { RequestMeta } from '../../common/request-meta.js';
import type { AuthContext } from '../../common/types.js';
import { prisma, type TransactionClient } from '../../database/prisma.js';
import { enrollmentSummaryInclude, studentCode, toEnrollmentSummary } from '../students/student.mapper.js';
import { createEnrollmentRecord, resolveStudentAccess } from '../students/students.service.js';
import { closeOpenAssignment } from '../assignments/assignments.service.js';
import { closeMembershipForEnrollment } from '../batches/batches.service.js';
import type { CreateEnrollmentInput, EnrollmentStatusInput } from './enrollments.schemas.js';

/** Loads an enrollment and checks the actor may see it (Sub-Teachers: only if assigned to *this* enrollment). */
export async function resolveEnrollmentAccess(actor: AuthContext, enrollmentId: string) {
  const enrollment = await prisma.enrollment.findUnique({
    where: { id: enrollmentId },
    include: { studentProfile: { select: { id: true, userId: true } } },
  });
  if (!enrollment) throw AppError.notFound('Enrollment not found');
  const view = await enrollmentPolicy.view(actor, enrollment);
  if (!view) throw AppError.forbidden();
  return { enrollment, view };
}

/** Maps user ids to names for history displays (actor columns are plain ids, users are never deleted). */
export async function userNames(db: TransactionClient | typeof prisma, ids: (string | null | undefined)[]) {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  const users = await db.user.findMany({ where: { id: { in: unique } }, select: { id: true, fullName: true } });
  return new Map(users.map((u) => [u.id, u.fullName]));
}

export async function listStudentEnrollments(actor: AuthContext, studentProfileId: string) {
  const { view } = await resolveStudentAccess(actor, studentProfileId);
  const enrollments = await prisma.enrollment.findMany({
    where: {
      studentProfileId,
      // Sub-Teachers only see the enrollments they currently teach.
      ...(view === 'assigned' ? { teacherAssignments: { some: { teacherProfileId: actor.teacherProfileId!, endAt: null } } } : {}),
    },
    include: enrollmentSummaryInclude,
    orderBy: { enrolledAt: 'asc' },
  });
  return enrollments.map(toEnrollmentSummary);
}

export async function getEnrollment(actor: AuthContext, id: string) {
  const { view } = await resolveEnrollmentAccess(actor, id);
  return loadEnrollmentDetail(prisma, id, view);
}

async function loadEnrollmentDetail(db: TransactionClient | typeof prisma, id: string, view: StudentView) {
  const e = await db.enrollment.findUniqueOrThrow({
    where: { id },
    include: {
      ...enrollmentSummaryInclude,
      studentProfile: { include: { user: { select: { fullName: true, phone: true } } } },
      statusChanges: { orderBy: { createdAt: 'desc' } },
    },
  });
  const names = await userNames(db, e.statusChanges.map((c) => c.changedByUserId));
  return {
    ...toEnrollmentSummary(e),
    student: { id: e.studentProfile.id, code: studentCode(e.studentProfile.id), fullName: e.studentProfile.user.fullName },
    // Status history is administrative detail; Sub-Teachers and students get the summary only.
    statusHistory:
      view === 'full' || view === 'staff'
        ? e.statusChanges.map((c) => ({
            id: c.id,
            fromStatus: c.fromStatus,
            toStatus: c.toStatus,
            reason: c.reason,
            changedBy: { userId: c.changedByUserId, fullName: names.get(c.changedByUserId) ?? 'Unknown' },
            createdAt: c.createdAt,
          }))
        : undefined,
  };
}

export async function createEnrollment(actor: AuthContext, studentProfileId: string, input: CreateEnrollmentInput, meta: RequestMeta) {
  const student = await prisma.studentProfile.findUnique({ where: { id: studentProfileId }, select: { id: true } });
  if (!student) throw AppError.notFound('Student not found');

  return prisma.$transaction(async (tx) => {
    const { enrollment, skill } = await createEnrollmentRecord(tx, {
      studentProfileId,
      skillId: input.skillId,
      actorUserId: actor.userId,
      ...(input.enrolledAt ? { enrolledAt: input.enrolledAt } : {}),
    });
    await recordAudit(
      {
        actor,
        action: AuditAction.ENROLLMENT_CREATED,
        entityType: 'Enrollment',
        entityId: enrollment.id,
        metadata: { studentProfileId, skillId: skill.id, skillName: skill.name },
        meta,
      },
      tx,
    );
    return loadEnrollmentDetail(tx, enrollment.id, 'full');
  });
}

/** Corrects the enrollment date (the only mutable field; status has its own audited endpoint). */
export async function updateEnrollment(actor: AuthContext, id: string, input: { enrolledAt: Date }, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    const enrollment = await tx.enrollment.findUnique({ where: { id } });
    if (!enrollment) throw AppError.notFound('Enrollment not found');
    await tx.enrollment.update({ where: { id }, data: { enrolledAt: input.enrolledAt } });
    await recordAudit(
      {
        actor,
        action: AuditAction.ENROLLMENT_UPDATED,
        entityType: 'Enrollment',
        entityId: id,
        metadata: { enrolledAt: { from: enrollment.enrolledAt, to: input.enrolledAt } },
        meta,
      },
      tx,
    );
    return loadEnrollmentDetail(tx, id, 'full');
  });
}

/**
 * Activates or deactivates an enrollment, recording history. Deactivation also closes the
 * open teacher assignment in the same transaction; reactivation requires the skill to be
 * active and does not restore any previous teacher automatically.
 */
export async function setEnrollmentStatus(actor: AuthContext, id: string, input: EnrollmentStatusInput, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM enrollments WHERE id = ${id}::uuid FOR UPDATE`;
    const enrollment = await tx.enrollment.findUnique({ where: { id }, include: { skill: true } });
    if (!enrollment) throw AppError.notFound('Enrollment not found');
    if (enrollment.status === input.status) throw AppError.badRequest(`Enrollment is already ${input.status.toLowerCase()}`);
    if (input.status === EnrollmentStatus.ACTIVE && enrollment.skill.status !== SkillStatus.ACTIVE) {
      throw new AppError(409, ErrorCode.SKILL_INACTIVE, `${enrollment.skill.name} is inactive; the enrollment cannot be reactivated`);
    }

    let endedAssignmentId: string | null = null;
    let endedMembershipId: string | null = null;
    if (input.status === EnrollmentStatus.INACTIVE) {
      endedAssignmentId = await closeOpenAssignment(tx, id, actor.userId, `Enrollment inactivated: ${input.reason}`);
      endedMembershipId = await closeMembershipForEnrollment(tx, id, actor.userId, `Enrollment inactivated: ${input.reason}`);
    }

    await tx.enrollment.update({
      where: { id },
      data: {
        status: input.status,
        inactivatedAt: input.status === EnrollmentStatus.INACTIVE ? new Date() : null,
        statusChanges: {
          create: { fromStatus: enrollment.status, toStatus: input.status, reason: input.reason, changedByUserId: actor.userId },
        },
      },
    });
    await recordAudit(
      {
        actor,
        action: AuditAction.ENROLLMENT_STATUS_CHANGED,
        entityType: 'Enrollment',
        entityId: id,
        reason: input.reason,
        metadata: { from: enrollment.status, to: input.status, endedAssignmentId, endedMembershipId },
        meta,
      },
      tx,
    );
    return loadEnrollmentDetail(tx, id, 'full');
  });
}
