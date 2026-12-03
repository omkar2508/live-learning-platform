import { UserStatus, type Prisma } from '@prisma/client';
import { AppError, ErrorCode } from '../../common/errors.js';
import { deriveRoles } from '../../common/rbac/roles.js';
import { prisma, type TransactionClient } from '../../database/prisma.js';
import { generateTemporaryPassword } from '../../utils/crypto.js';
import { hashPassword } from '../auth/password.service.js';

type ProfileKind = 'studentProfile' | 'teacherProfile';

const PROFILE_LABEL: Record<ProfileKind, string> = { studentProfile: 'student', teacherProfile: 'teacher' };

export interface NewIdentityInput {
  fullName: string;
  phone: string;
  email?: string | null;
  emailVerified?: boolean;
  /** Explicit admin confirmation to attach the new profile to an existing person. */
  existingUserId?: string;
}

export type PreparedIdentity =
  | { mode: 'new'; temporaryPassword: string; passwordHash: string }
  | { mode: 'existing'; userId: string; existingProfileId: string | null };

interface PrepareOptions {
  /**
   * Lead conversion reuses an existing profile of the same kind (after confirmation)
   * instead of failing with PHONE_ALREADY_EXISTS.
   */
  reuseExistingProfile?: boolean;
}

/**
 * Enforces "one human = one User" when an admin creates a role profile:
 *  - phone unknown            -> a new User with a CSPRNG temporary password is prepared;
 *  - phone has this profile   -> 409 PHONE_ALREADY_EXISTS;
 *  - phone has other roles    -> 409 EXISTING_USER_CONFIRMATION_REQUIRED until the admin
 *                                resubmits with existingUserId, then the profile is linked.
 * Password hashing happens here, outside the transaction that creates the rows.
 */
export async function prepareIdentity(
  input: NewIdentityInput,
  kind: ProfileKind,
  options: PrepareOptions = {},
): Promise<PreparedIdentity> {
  const existing = await prisma.user.findUnique({
    where: { phone: input.phone },
    include: { adminProfile: true, teacherProfile: true, studentProfile: true },
  });

  if (!existing) {
    if (input.existingUserId) throw AppError.badRequest('existingUserId does not match the phone number');
    const temporaryPassword = generateTemporaryPassword();
    return { mode: 'new', temporaryPassword, passwordHash: await hashPassword(temporaryPassword) };
  }

  if (existing[kind] && !options.reuseExistingProfile) {
    throw AppError.conflict(
      `A ${PROFILE_LABEL[kind]} with this phone number already exists`,
      ErrorCode.PHONE_ALREADY_EXISTS,
    );
  }

  if (input.existingUserId !== existing.id) {
    throw new AppError(
      409,
      ErrorCode.EXISTING_USER_CONFIRMATION_REQUIRED,
      existing[kind]
        ? `This phone number already belongs to ${PROFILE_LABEL[kind]} ${existing.fullName}. Confirm to reuse that existing record.`
        : `This phone number already belongs to ${existing.fullName}. Confirm to add a ${PROFILE_LABEL[kind]} profile to the same person.`,
      { userId: existing.id, fullName: existing.fullName, roles: deriveRoles(existing), status: existing.status },
    );
  }

  return { mode: 'existing', userId: existing.id, existingProfileId: existing[kind]?.id ?? null };
}

/** Creates the User row (new identity) or returns the existing user id, inside the caller's transaction. */
export async function materializeIdentity(
  tx: TransactionClient,
  prepared: PreparedIdentity,
  input: NewIdentityInput,
): Promise<string> {
  if (prepared.mode === 'existing') {
    // Keep the person's existing credentials and identity; only fill a missing email.
    const user = await tx.user.findUniqueOrThrow({ where: { id: prepared.userId } });
    if (!user.email && input.email) {
      await tx.user.update({
        where: { id: user.id },
        data: { email: input.email, emailVerifiedAt: input.emailVerified ? new Date() : null },
      });
    }
    return user.id;
  }

  const created = await tx.user.create({
    data: {
      fullName: input.fullName,
      phone: input.phone,
      email: input.email ?? null,
      emailVerifiedAt: input.emailVerified && input.email ? new Date() : null,
      passwordHash: prepared.passwordHash,
      mustChangePassword: true,
      status: UserStatus.ACTIVE,
    },
  });
  return created.id;
}

/**
 * Applies the email-verification rules when an admin edits identity fields:
 * a changed email is unverified unless the admin confirms it in the same request.
 */
export function resolveEmailVerification(
  current: { email: string | null; emailVerifiedAt: Date | null },
  input: { email?: string | null; emailVerified?: boolean },
): Date | null {
  const emailChanged = input.email !== undefined && input.email !== current.email;
  const nextEmail = input.email !== undefined ? input.email : current.email;
  if (input.emailVerified && !nextEmail) throw AppError.badRequest('Cannot verify an empty email');

  if (input.emailVerified === false || (emailChanged && input.emailVerified !== true)) return null;
  if (input.emailVerified === true && (emailChanged || !current.emailVerifiedAt)) return new Date();
  return current.emailVerifiedAt;
}

export async function assertPhoneAvailable(db: TransactionClient | typeof prisma, phone: string, exceptUserId?: string) {
  const existing = await db.user.findUnique({ where: { phone }, select: { id: true } });
  if (existing && existing.id !== exceptUserId) {
    throw AppError.conflict('A user with this phone number already exists', ErrorCode.PHONE_ALREADY_EXISTS);
  }
}

/** Updates shared identity fields (name, phone, email) on behalf of an admin. Returns changed field names. */
export async function updateIdentityFields(
  tx: TransactionClient,
  userId: string,
  input: { fullName?: string; phone?: string; email?: string | null; emailVerified?: boolean },
) {
  const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
  if (input.phone && input.phone !== user.phone) await assertPhoneAvailable(tx, input.phone, user.id);

  const data: Prisma.UserUpdateInput = {
    ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
    ...(input.phone !== undefined ? { phone: input.phone } : {}),
    ...(input.email !== undefined ? { email: input.email } : {}),
    emailVerifiedAt: resolveEmailVerification(user, input),
  };
  await tx.user.update({ where: { id: userId }, data });
}
