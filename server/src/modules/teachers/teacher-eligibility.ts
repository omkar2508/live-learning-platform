import { UserStatus } from '@prisma/client';
import { AppError, ErrorCode } from '../../common/errors.js';
import type { prisma, TransactionClient } from '../../database/prisma.js';

interface EligibilityOptions {
  /** Demo slots must be conducted by a Main Teacher. */
  requireMainTeacher?: boolean;
  /** Demo evaluations recommend a Sub-Teacher. */
  requireSubTeacher?: boolean;
  label?: string;
}

/**
 * Single source of truth for "may this teacher take on new work for this skill?":
 * the account is ACTIVE and an active TeacherSkill exists for the skill.
 * Used by teacher assignment, demo slots, evaluations, batches, substitutes and sessions.
 */
export async function assertEligibleTeacher(
  db: TransactionClient | typeof prisma,
  teacherProfileId: string,
  skillId: string,
  options: EligibilityOptions = {},
) {
  const teacher = await db.teacherProfile.findUnique({
    where: { id: teacherProfileId },
    include: { user: { select: { id: true, status: true, fullName: true } } },
  });
  if (!teacher) throw AppError.notFound(`${options.label ?? 'Teacher'} not found`);
  if (options.requireMainTeacher && !teacher.isMainTeacher) {
    throw new AppError(409, ErrorCode.TEACHER_NOT_MAIN, `${teacher.user.fullName} is not a Main Teacher`);
  }
  if (options.requireSubTeacher && teacher.isMainTeacher) {
    throw AppError.badRequest(`${teacher.user.fullName} is a Main Teacher; recommend a Sub-Teacher`);
  }
  if (teacher.user.status !== UserStatus.ACTIVE) {
    throw new AppError(409, ErrorCode.TEACHER_INACTIVE, `${teacher.user.fullName} is not active`);
  }
  const qualification = await db.teacherSkill.findUnique({
    where: { teacherProfileId_skillId: { teacherProfileId, skillId } },
  });
  if (!qualification || qualification.removedAt) {
    throw new AppError(409, ErrorCode.TEACHER_NOT_QUALIFIED, `${teacher.user.fullName} is not qualified to teach this skill`);
  }
  return teacher;
}
