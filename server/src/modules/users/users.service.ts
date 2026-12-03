import { Prisma, Role, UserStatus } from '@prisma/client';
import { AuditAction, recordAudit } from '../../common/audit/audit.service.js';
import { AppError, ErrorCode } from '../../common/errors.js';
import { userPolicy } from '../../common/rbac/policies.js';
import { deriveRoles } from '../../common/rbac/roles.js';
import type { RequestMeta } from '../../common/request-meta.js';
import type { AuthContext } from '../../common/types.js';
import { prisma } from '../../database/prisma.js';
import { generateTemporaryPassword } from '../../utils/crypto.js';
import { hashPassword } from '../auth/password.service.js';
import { revokeAllUserSessions, SessionRevocationReason } from '../auth/session.service.js';
import {
  assertGuardianRequirement,
  emergencyContactCreateData,
  guardianCreateData,
  syncEmergencyContacts,
  syncGuardians,
} from '../students/student-profile.service.js';
import { toUserDto, userWithProfilesInclude } from './user.mapper.js';
import { assertPhoneAvailable, resolveEmailVerification } from './identity.service.js';
import type { CreateUserInput, ListUsersQuery, UpdateStatusInput, UpdateUserInput } from './users.schemas.js';

const ROLE_FILTERS: Record<Role, Prisma.UserWhereInput> = {
  [Role.ADMIN]: { adminProfile: { isNot: null } },
  [Role.MAIN_TEACHER]: { teacherProfile: { is: { isMainTeacher: true } } },
  [Role.SUB_TEACHER]: { teacherProfile: { is: { isMainTeacher: false } } },
  [Role.STUDENT]: { studentProfile: { isNot: null } },
};

function assertNotSelf(actor: AuthContext, targetId: string, message: string) {
  if (actor.userId === targetId) throw AppError.badRequest(message);
}

export async function listUsers(actor: AuthContext, query: ListUsersQuery) {
  const filters: Prisma.UserWhereInput[] = [userPolicy.listScope(actor)];
  if (query.role) filters.push(ROLE_FILTERS[query.role]);
  if (query.status) filters.push({ status: query.status });
  if (query.search) {
    const digits = query.search.replace(/\D/g, '');
    filters.push({
      OR: [
        { fullName: { contains: query.search, mode: 'insensitive' } },
        { email: { contains: query.search, mode: 'insensitive' } },
        ...(digits.length >= 3 ? [{ phone: { contains: digits } }] : []),
      ],
    });
  }
  const where: Prisma.UserWhereInput = { AND: filters };

  const [total, users] = await prisma.$transaction([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      include: userWithProfilesInclude,
      orderBy: { createdAt: 'desc' },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
  ]);

  return {
    data: users.map(toUserDto),
    meta: { page: query.page, pageSize: query.pageSize, total, totalPages: Math.ceil(total / query.pageSize) },
  };
}

export async function getUser(actor: AuthContext, id: string) {
  const user = await prisma.user.findUnique({ where: { id }, include: userWithProfilesInclude });
  if (!user) throw AppError.notFound('User not found');
  if (!userPolicy.canView(actor, user)) throw AppError.forbidden();
  return toUserDto(user);
}

/**
 * Creates one identity with the requested profiles. The server generates the initial
 * password, returns it exactly once, and forces a change at first login.
 */
export async function createUser(actor: AuthContext, input: CreateUserInput, meta: RequestMeta) {
  await assertPhoneAvailable(prisma, input.phone);

  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);
  const isTeacher = input.roles.includes(Role.MAIN_TEACHER) || input.roles.includes(Role.SUB_TEACHER);
  const student = input.studentProfile;

  const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        fullName: input.fullName,
        phone: input.phone,
        email: input.email ?? null,
        emailVerifiedAt: input.emailVerified && input.email ? new Date() : null,
        passwordHash,
        mustChangePassword: true,
        status: UserStatus.ACTIVE,
        ...(input.roles.includes(Role.ADMIN) ? { adminProfile: { create: {} } } : {}),
        ...(isTeacher
          ? {
              teacherProfile: {
                create: {
                  isMainTeacher: input.roles.includes(Role.MAIN_TEACHER),
                  qualification: input.teacherProfile?.qualification ?? null,
                },
              },
            }
          : {}),
        ...(student
          ? {
              studentProfile: {
                create: {
                  dateOfBirth: student.dateOfBirth,
                  guardians: { create: student.guardians.map((g) => guardianCreateData(g, actor.userId)) },
                  emergencyContacts: { create: student.emergencyContacts.map(emergencyContactCreateData) },
                },
              },
            }
          : {}),
      },
      include: userWithProfilesInclude,
    });

    await recordAudit(
      {
        actor,
        action: AuditAction.USER_CREATED,
        entityType: 'User',
        entityId: created.id,
        metadata: { roles: deriveRoles(created) },
        meta,
      },
      tx,
    );
    return created;
  });

  return { user: toUserDto(user), temporaryPassword };
}

export async function updateUser(actor: AuthContext, id: string, input: UpdateUserInput, meta: RequestMeta) {
  const updated = await prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id }, include: userWithProfilesInclude });
    if (!user) throw AppError.notFound('User not found');
    const rolesBefore = deriveRoles(user);

    // --- Core identity fields -------------------------------------------------
    if (input.phone && input.phone !== user.phone) await assertPhoneAvailable(tx, input.phone, user.id);

    const emailVerifiedAt = resolveEmailVerification(user, input);

    await tx.user.update({
      where: { id },
      data: {
        ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.email !== undefined ? { email: input.email } : {}),
        emailVerifiedAt,
      },
    });

    // --- Role assignment --------------------------------------------------------
    if (input.roles) {
      const next = new Set(input.roles);

      if (user.adminProfile && !next.has(Role.ADMIN)) {
        assertNotSelf(actor, id, 'You cannot remove your own ADMIN role');
        await tx.adminProfile.delete({ where: { userId: id } });
      } else if (!user.adminProfile && next.has(Role.ADMIN)) {
        await tx.adminProfile.create({ data: { userId: id } });
      }

      const wantsTeacher = next.has(Role.MAIN_TEACHER) || next.has(Role.SUB_TEACHER);
      if (user.teacherProfile && !wantsTeacher) {
        throw AppError.conflict('Removing a teacher profile is not supported. Deactivate the account instead.');
      }
      if (wantsTeacher) {
        const isMainTeacher = next.has(Role.MAIN_TEACHER);
        if (user.teacherProfile) {
          if (user.teacherProfile.isMainTeacher !== isMainTeacher) {
            await tx.teacherProfile.update({ where: { userId: id }, data: { isMainTeacher } });
          }
        } else {
          await tx.teacherProfile.create({
            data: { userId: id, isMainTeacher, qualification: input.teacherProfile?.qualification ?? null },
          });
        }
      }

      if (user.studentProfile && !next.has(Role.STUDENT)) {
        throw AppError.conflict('Removing a student profile is not supported. Deactivate the account instead.');
      }
      if (!user.studentProfile && next.has(Role.STUDENT)) {
        const sp = input.studentProfile;
        if (!sp?.dateOfBirth || !sp.emergencyContacts?.length) {
          throw AppError.badRequest('dateOfBirth and at least one emergency contact are required to add the STUDENT role');
        }
        await tx.studentProfile.create({
          data: {
            userId: id,
            dateOfBirth: sp.dateOfBirth,
            guardians: { create: (sp.guardians ?? []).map((g) => guardianCreateData(g, actor.userId)) },
            emergencyContacts: { create: sp.emergencyContacts.map(emergencyContactCreateData) },
          },
        });
      }
    }

    // --- Profile details ---------------------------------------------------------
    if (input.teacherProfile?.qualification !== undefined) {
      const teacher = await tx.teacherProfile.findUnique({ where: { userId: id } });
      if (!teacher) throw AppError.badRequest('User does not have a teacher profile');
      await tx.teacherProfile.update({ where: { userId: id }, data: { qualification: input.teacherProfile.qualification } });
    }

    if (input.studentProfile && user.studentProfile) {
      const sp = input.studentProfile;
      const studentProfileId = user.studentProfile.id;
      if (sp.dateOfBirth) await tx.studentProfile.update({ where: { id: studentProfileId }, data: { dateOfBirth: sp.dateOfBirth } });
      if (sp.guardians) await syncGuardians(tx, studentProfileId, sp.guardians, actor.userId);
      if (sp.emergencyContacts) await syncEmergencyContacts(tx, studentProfileId, sp.emergencyContacts);
    } else if (input.studentProfile && !input.roles?.includes(Role.STUDENT)) {
      throw AppError.badRequest('User does not have a student profile');
    }

    const result = await tx.user.findUniqueOrThrow({ where: { id }, include: userWithProfilesInclude });
    if (result.studentProfile) {
      assertGuardianRequirement(result.studentProfile.dateOfBirth, result.studentProfile.guardians.length);
    }

    const rolesAfter = deriveRoles(result);
    const changedFields = Object.keys(input).filter((k) => input[k as keyof UpdateUserInput] !== undefined);
    await recordAudit(
      { actor, action: AuditAction.USER_UPDATED, entityType: 'User', entityId: id, metadata: { changedFields }, meta },
      tx,
    );
    if (rolesBefore.join() !== rolesAfter.join()) {
      await recordAudit(
        {
          actor,
          action: AuditAction.USER_ROLES_CHANGED,
          entityType: 'User',
          entityId: id,
          metadata: { before: rolesBefore, after: rolesAfter },
          meta,
        },
        tx,
      );
    }
    return result;
  });

  return toUserDto(updated);
}

/** Activates, deactivates or suspends an account. Non-active accounts lose every session immediately. */
export async function updateStatus(actor: AuthContext, id: string, input: UpdateStatusInput, meta: RequestMeta) {
  assertNotSelf(actor, id, 'You cannot change the status of your own account');

  const updated = await prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id }, select: { id: true, status: true } });
    if (!user) throw AppError.notFound('User not found');

    const result = await tx.user.update({ where: { id }, data: { status: input.status }, include: userWithProfilesInclude });
    const sessionsRevoked =
      input.status === UserStatus.ACTIVE
        ? 0
        : await revokeAllUserSessions(id, SessionRevocationReason.STATUS_CHANGED, { db: tx });

    await recordAudit(
      {
        actor,
        action: AuditAction.USER_STATUS_CHANGED,
        entityType: 'User',
        entityId: id,
        reason: input.reason,
        metadata: { from: user.status, to: input.status, sessionsRevoked },
        meta,
      },
      tx,
    );
    return result;
  });

  return toUserDto(updated);
}

/** Admin-assisted reset: issues a one-time temporary password and signs the user out everywhere. */
export async function adminResetPassword(actor: AuthContext, id: string, meta: RequestMeta) {
  assertNotSelf(actor, id, 'Use change password to update your own password');

  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);

  await prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id }, select: { id: true } });
    if (!user) throw AppError.notFound('User not found');

    await tx.user.update({
      where: { id },
      data: { passwordHash, mustChangePassword: true, passwordChangedAt: new Date() },
    });
    await tx.passwordResetToken.updateMany({ where: { userId: id, usedAt: null }, data: { usedAt: new Date() } });
    const sessionsRevoked = await revokeAllUserSessions(id, SessionRevocationReason.ADMIN_PASSWORD_RESET, { db: tx });
    await recordAudit(
      {
        actor,
        action: AuditAction.USER_PASSWORD_RESET_BY_ADMIN,
        entityType: 'User',
        entityId: id,
        metadata: { sessionsRevoked },
        meta,
      },
      tx,
    );
  });

  return { temporaryPassword };
}
