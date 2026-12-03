import { UserStatus } from '@prisma/client';
import { AuditAction, recordAudit } from '../../common/audit/audit.service.js';
import { AppError, ErrorCode } from '../../common/errors.js';
import { mailer } from '../../common/mail/mailer.js';
import { deriveRoles } from '../../common/rbac/roles.js';
import type { RequestMeta } from '../../common/request-meta.js';
import type { AuthContext } from '../../common/types.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { prisma } from '../../database/prisma.js';
import { generateToken, sha256 } from '../../utils/crypto.js';
import { toUserDto, userWithProfilesInclude } from '../users/user.mapper.js';
import type { ChangePasswordInput, ForgotPasswordInput, LoginInput, ResetPasswordInput } from './auth.schemas.js';
import {
  assertPasswordAllowed,
  hashPassword,
  needsRehash,
  verifyAgainstDummy,
  verifyPassword,
} from './password.service.js';
import {
  createSession,
  findSessionByRefreshToken,
  revokeAllUserSessions,
  revokeSession,
  rotateSession,
  SessionRevocationReason,
} from './session.service.js';
import { signAccessToken } from './token.service.js';

function issueAccessToken(userId: string, sessionId: string) {
  return { accessToken: signAccessToken({ sub: userId, sid: sessionId }), expiresIn: env.ACCESS_TOKEN_TTL_SECONDS };
}

function assertActive(status: UserStatus) {
  if (status === UserStatus.SUSPENDED) {
    throw new AppError(403, ErrorCode.ACCOUNT_SUSPENDED, 'This account has been suspended. Please contact the administrator.');
  }
  if (status === UserStatus.INACTIVE) {
    throw new AppError(403, ErrorCode.ACCOUNT_INACTIVE, 'This account is inactive. Please contact the administrator.');
  }
}

const invalidCredentials = () =>
  new AppError(401, ErrorCode.INVALID_CREDENTIALS, 'Invalid phone number or password');

export async function login(input: LoginInput, meta: RequestMeta) {
  const user = await prisma.user.findUnique({ where: { phone: input.phone }, include: userWithProfilesInclude });

  const passwordOk = user
    ? await verifyPassword(user.passwordHash, input.password)
    : await verifyAgainstDummy(input.password);

  if (!user || !passwordOk) {
    await recordAudit({
      action: AuditAction.LOGIN_FAILED,
      entityType: 'User',
      entityId: user?.id ?? null,
      metadata: { reason: user ? 'bad_password' : 'unknown_phone' },
      meta,
    });
    throw invalidCredentials();
  }

  // Status is only revealed after a correct password, so it cannot be probed.
  assertActive(user.status);
  const roles = deriveRoles(user);
  if (roles.length === 0) throw AppError.forbidden('This account has no role assigned');

  const { session, refreshToken } = await createSession(user.id, input.rememberMe, meta);
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: {
      lastLoginAt: new Date(),
      // Transparently upgrade hashes when the Argon2 parameters are raised.
      ...(needsRehash(user.passwordHash) ? { passwordHash: await hashPassword(input.password) } : {}),
    },
    include: userWithProfilesInclude,
  });
  await recordAudit({
    actor: { userId: user.id, roles },
    action: AuditAction.LOGIN_SUCCEEDED,
    entityType: 'AuthSession',
    entityId: session.id,
    meta,
  });

  return {
    ...issueAccessToken(user.id, session.id),
    user: toUserDto(updated),
    session: { refreshToken, rememberMe: session.rememberMe, expiresAt: session.expiresAt },
  };
}

/**
 * Exchanges a refresh token for a new access token. Returns `refresh` only when the
 * cookie must be replaced (normal rotation).
 */
export async function refresh(rawToken: string | undefined, meta: RequestMeta) {
  if (!rawToken) throw AppError.unauthenticated('No active session');

  const result = await rotateSession(rawToken);
  if (result.status === 'invalid') throw AppError.unauthenticated('Session has ended. Please sign in again.');
  if (result.status === 'reused') {
    await recordAudit({
      action: AuditAction.REFRESH_TOKEN_REUSE,
      entityType: 'AuthSession',
      entityId: result.sessionId,
      metadata: { userId: result.userId },
      meta,
    });
    throw AppError.unauthenticated('Session has ended. Please sign in again.');
  }

  const user = await prisma.user.findUnique({ where: { id: result.userId }, include: userWithProfilesInclude });
  if (!user || user.status !== UserStatus.ACTIVE) {
    await revokeSession(result.sessionId, SessionRevocationReason.STATUS_CHANGED);
    throw AppError.unauthenticated('Account is not active');
  }

  return {
    ...issueAccessToken(user.id, result.sessionId),
    user: toUserDto(user),
    refresh:
      result.status === 'rotated'
        ? { refreshToken: result.refreshToken, rememberMe: result.rememberMe, expiresAt: result.expiresAt }
        : null,
  };
}

export async function logout(rawToken: string | undefined, meta: RequestMeta) {
  if (!rawToken) return;
  const session = await findSessionByRefreshToken(rawToken);
  if (!session || session.revokedAt) return;
  await revokeSession(session.id, SessionRevocationReason.LOGOUT);
  await recordAudit({
    actor: { userId: session.userId, roles: [] },
    action: AuditAction.LOGOUT,
    entityType: 'AuthSession',
    entityId: session.id,
    meta,
  });
}

export async function getCurrentUser(auth: AuthContext) {
  const user = await prisma.user.findUnique({ where: { id: auth.userId }, include: userWithProfilesInclude });
  if (!user) throw AppError.unauthenticated();
  return toUserDto(user);
}

/** Changes the password and signs out every other session; the current one stays signed in. */
export async function changePassword(auth: AuthContext, input: ChangePasswordInput, meta: RequestMeta) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: auth.userId } });
  if (!(await verifyPassword(user.passwordHash, input.currentPassword))) {
    throw new AppError(400, ErrorCode.INVALID_CREDENTIALS, 'Current password is incorrect');
  }
  assertPasswordAllowed(input.newPassword, { phone: user.phone });
  const passwordHash = await hashPassword(input.newPassword);

  const revoked = await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { passwordHash, mustChangePassword: false, passwordChangedAt: new Date() },
    });
    // Any outstanding reset link is now stale.
    await tx.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } });
    const count = await revokeAllUserSessions(user.id, SessionRevocationReason.PASSWORD_CHANGED, {
      exceptSessionId: auth.sessionId,
      db: tx,
    });
    await recordAudit(
      {
        actor: auth,
        action: AuditAction.PASSWORD_CHANGED,
        entityType: 'User',
        entityId: user.id,
        metadata: { otherSessionsRevoked: count },
        meta,
      },
      tx,
    );
    return count;
  });

  return { otherSessionsRevoked: revoked };
}

/**
 * Starts the email reset flow. Always resolves the same way regardless of whether the
 * account exists or has a verified email, so the endpoint cannot be used to enumerate users.
 */
export async function forgotPassword(input: ForgotPasswordInput, meta: RequestMeta) {
  const user = await prisma.user.findUnique({ where: { phone: input.phone } });
  if (!user || user.status !== UserStatus.ACTIVE) return;

  if (!user.email || !user.emailVerifiedAt) {
    await recordAudit({
      action: AuditAction.PASSWORD_RESET_UNAVAILABLE,
      entityType: 'User',
      entityId: user.id,
      metadata: { reason: user.email ? 'email_unverified' : 'no_email' },
      meta,
    });
    return;
  }

  const rawToken = generateToken(32);
  const expiresAt = new Date(Date.now() + env.PASSWORD_RESET_TTL_MINUTES * 60_000);

  await prisma.$transaction(async (tx) => {
    // Only the newest link is valid.
    await tx.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } });
    await tx.passwordResetToken.create({
      data: { userId: user.id, tokenHash: sha256(rawToken), expiresAt, requestedIp: meta.ipAddress },
    });
    await recordAudit({ action: AuditAction.PASSWORD_RESET_REQUESTED, entityType: 'User', entityId: user.id, meta }, tx);
  });

  const resetUrl = `${env.APP_URL}/reset-password?token=${encodeURIComponent(rawToken)}`;
  const minutes = env.PASSWORD_RESET_TTL_MINUTES;
  // Not awaited, so response time does not reveal whether an email was sent.
  mailer
    .send({
      to: user.email,
      subject: 'Reset your password',
      text:
        `Hello ${user.fullName},\n\nA password reset was requested for your account.\n` +
        `Open this link within ${minutes} minutes to choose a new password:\n\n${resetUrl}\n\n` +
        `If you did not request this, you can ignore this email.`,
    })
    .catch((err: unknown) => logger.error({ err, userId: user.id }, 'Failed to send password reset email'));
}

/** Consumes a single-use reset token, sets the new password and signs out all sessions. */
export async function resetPassword(input: ResetPasswordInput, meta: RequestMeta) {
  const tokenHash = sha256(input.token);
  const invalid = () =>
    new AppError(400, ErrorCode.INVALID_RESET_TOKEN, 'This reset link is invalid or has expired. Please request a new one.');

  const token = await prisma.passwordResetToken.findUnique({ where: { tokenHash }, include: { user: true } });
  if (!token || token.usedAt || token.expiresAt <= new Date() || token.user.status !== UserStatus.ACTIVE) {
    throw invalid();
  }
  assertPasswordAllowed(input.newPassword, { phone: token.user.phone });
  const passwordHash = await hashPassword(input.newPassword);

  await prisma.$transaction(async (tx) => {
    // Atomic claim: if two requests race with the same token only one succeeds.
    const claimed = await tx.passwordResetToken.updateMany({
      where: { id: token.id, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    if (claimed.count !== 1) throw invalid();

    await tx.user.update({
      where: { id: token.userId },
      data: { passwordHash, mustChangePassword: false, passwordChangedAt: new Date() },
    });
    await tx.passwordResetToken.updateMany({ where: { userId: token.userId, usedAt: null }, data: { usedAt: new Date() } });
    await revokeAllUserSessions(token.userId, SessionRevocationReason.PASSWORD_RESET, { db: tx });
    await recordAudit({ action: AuditAction.PASSWORD_RESET_COMPLETED, entityType: 'User', entityId: token.userId, meta }, tx);
  });
}
