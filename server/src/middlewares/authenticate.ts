import type { RequestHandler } from 'express';
import { UserStatus } from '@prisma/client';
import { AppError, ErrorCode } from '../common/errors.js';
import { deriveRoles } from '../common/rbac/roles.js';
import { prisma } from '../database/prisma.js';
import { verifyAccessToken } from '../modules/auth/token.service.js';

interface AuthenticateOptions {
  /**
   * Allow users who must change their (temporary) password. Only the endpoints needed
   * to complete that change — me, change-password — set this.
   */
  allowPendingPasswordChange?: boolean;
}

/**
 * Verifies the Bearer access token AND the backing session on every request, so
 * logout, password changes and suspensions take effect immediately rather than
 * when the access token expires.
 */
export function authenticate(options: AuthenticateOptions = {}): RequestHandler {
  return async (req, _res, next) => {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw AppError.unauthenticated();

    const claims = verifyAccessToken(header.slice('Bearer '.length).trim());

    const session = await prisma.authSession.findUnique({
      where: { id: claims.sid },
      include: {
        user: {
          select: {
            id: true,
            status: true,
            mustChangePassword: true,
            adminProfile: { select: { id: true } },
            teacherProfile: { select: { id: true, isMainTeacher: true } },
            studentProfile: { select: { id: true } },
          },
        },
      },
    });

    if (!session || session.userId !== claims.sub || session.revokedAt || session.expiresAt <= new Date()) {
      throw AppError.unauthenticated('Session has ended. Please sign in again.');
    }
    if (session.user.status !== UserStatus.ACTIVE) {
      throw AppError.unauthenticated('Account is not active');
    }

    req.auth = {
      userId: session.user.id,
      sessionId: session.id,
      roles: deriveRoles(session.user),
      mustChangePassword: session.user.mustChangePassword,
      teacherProfileId: session.user.teacherProfile?.id ?? null,
      studentProfileId: session.user.studentProfile?.id ?? null,
    };

    if (req.auth.mustChangePassword && !options.allowPendingPasswordChange) {
      throw new AppError(403, ErrorCode.PASSWORD_CHANGE_REQUIRED, 'You must change your password before continuing');
    }
    next();
  };
}
