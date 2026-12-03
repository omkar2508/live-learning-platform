import type { Prisma } from '@prisma/client';
import { deriveRoles, ROLE_PRECEDENCE, type Role } from '../../common/rbac/roles.js';
import { isMinor, toIsoDate } from '../students/student.rules.js';

/** Standard include for loading a user with every profile. */
export const userWithProfilesInclude = {
  adminProfile: true,
  teacherProfile: true,
  studentProfile: {
    include: {
      guardians: { where: { deactivatedAt: null }, orderBy: { createdAt: 'asc' } },
      emergencyContacts: { orderBy: { createdAt: 'asc' } },
    },
  },
} satisfies Prisma.UserInclude;

export type UserWithProfiles = Prisma.UserGetPayload<{ include: typeof userWithProfilesInclude }>;

function primaryRole(roles: Role[]): Role | null {
  return ROLE_PRECEDENCE.find((r) => roles.includes(r)) ?? null;
}

/**
 * The only shape in which users leave the API. Whitelists fields explicitly so
 * secrets (passwordHash, tokens) can never leak through a new column.
 */
export function toUserDto(user: UserWithProfiles) {
  const roles = deriveRoles(user);
  const student = user.studentProfile;
  return {
    id: user.id,
    fullName: user.fullName,
    phone: user.phone,
    email: user.email,
    emailVerified: user.emailVerifiedAt !== null,
    status: user.status,
    roles,
    primaryRole: primaryRole(roles),
    mustChangePassword: user.mustChangePassword,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    lastLoginAt: user.lastLoginAt,
    hasProfilePhoto: user.profilePhotoFileId !== null,
    adminProfile: user.adminProfile ? { id: user.adminProfile.id, createdAt: user.adminProfile.createdAt } : null,
    teacherProfile: user.teacherProfile
      ? {
          id: user.teacherProfile.id,
          isMainTeacher: user.teacherProfile.isMainTeacher,
          qualification: user.teacherProfile.qualification,
          createdAt: user.teacherProfile.createdAt,
        }
      : null,
    studentProfile: student
      ? {
          id: student.id,
          dateOfBirth: toIsoDate(student.dateOfBirth),
          isMinor: isMinor(student.dateOfBirth),
          location: { area: student.area, city: student.city, state: student.state, pinCode: student.pinCode },
          createdAt: student.createdAt,
          guardians: student.guardians.map((g) => ({
            id: g.id,
            name: g.name,
            relationship: g.relationship,
            phone: g.phone,
            email: g.email,
            consentMetadata: g.consentMetadata,
            createdAt: g.createdAt,
          })),
          emergencyContacts: student.emergencyContacts.map((c) => ({
            id: c.id,
            name: c.name,
            relationship: c.relationship,
            phone: c.phone,
            createdAt: c.createdAt,
          })),
        }
      : null,
  };
}

export type UserDto = ReturnType<typeof toUserDto>;
