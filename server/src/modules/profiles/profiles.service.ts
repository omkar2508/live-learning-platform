import { AuditAction, recordAudit } from '../../common/audit/audit.service.js';
import { AppError } from '../../common/errors.js';
import type { RequestMeta } from '../../common/request-meta.js';
import type { AuthContext } from '../../common/types.js';
import { prisma } from '../../database/prisma.js';
import { toUserDto, userWithProfilesInclude } from '../users/user.mapper.js';
import type { UpdateMyProfileInput } from './profiles.schemas.js';

export async function getMyProfile(auth: AuthContext) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: auth.userId }, include: userWithProfilesInclude });
  return toUserDto(user);
}

export async function updateMyProfile(auth: AuthContext, input: UpdateMyProfileInput, meta: RequestMeta) {
  const updated = await prisma.$transaction(async (tx) => {
    const user = await tx.user.findUniqueOrThrow({
      where: { id: auth.userId },
      include: { teacherProfile: true, studentProfile: true },
    });

    if (input.qualification !== undefined && !user.teacherProfile) {
      throw AppError.badRequest('Only teachers can set a qualification');
    }
    const locationKeys = ['area', 'city', 'state', 'pinCode'] as const;
    const locationInput = Object.fromEntries(locationKeys.filter((k) => input[k] !== undefined).map((k) => [k, input[k]]));
    if (Object.keys(locationInput).length > 0) {
      if (!user.studentProfile) throw AppError.badRequest('Only students have a location on their profile');
      await tx.studentProfile.update({ where: { id: user.studentProfile.id }, data: locationInput });
    }

    // A self-edited email is unverified until confirmed again.
    const emailChanged = input.email !== undefined && input.email !== user.email;

    await tx.user.update({
      where: { id: user.id },
      data: {
        ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
        ...(emailChanged ? { email: input.email, emailVerifiedAt: null } : {}),
        ...(input.qualification !== undefined
          ? { teacherProfile: { update: { qualification: input.qualification } } }
          : {}),
      },
    });

    await recordAudit(
      {
        actor: auth,
        action: AuditAction.PROFILE_UPDATED,
        entityType: 'User',
        entityId: user.id,
        metadata: { changedFields: Object.keys(input) },
        meta,
      },
      tx,
    );
    return tx.user.findUniqueOrThrow({ where: { id: user.id }, include: userWithProfilesInclude });
  });

  return toUserDto(updated);
}
