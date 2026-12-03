import type { CookieOptions, Response } from 'express';
import { prisma, type TransactionClient } from '../../database/prisma.js';
import { env, isProduction } from '../../config/env.js';
import type { RequestMeta } from '../../common/request-meta.js';
import { generateToken, safeEqualHex, sha256 } from '../../utils/crypto.js';

export const REFRESH_COOKIE_NAME = 'llp_rt';
const REFRESH_COOKIE_PATH = '/api/v1/auth';
/** A just-rotated token is still honoured this long, for parallel refreshes from several tabs. */
const ROTATION_GRACE_MS = 30_000;

export const SessionRevocationReason = {
  LOGOUT: 'logout',
  PASSWORD_CHANGED: 'password_changed',
  PASSWORD_RESET: 'password_reset',
  ADMIN_PASSWORD_RESET: 'admin_password_reset',
  STATUS_CHANGED: 'status_changed',
  TOKEN_REUSE: 'refresh_token_reuse',
} as const;

function sessionExpiry(rememberMe: boolean, from = new Date()): Date {
  const ms = rememberMe ? env.REMEMBER_ME_TTL_DAYS * 86_400_000 : env.SESSION_TTL_HOURS * 3_600_000;
  return new Date(from.getTime() + ms);
}

function parseRefreshToken(raw: string): { sessionId: string; secret: string } | null {
  const [sessionId, secret, ...rest] = raw.split('.');
  if (!sessionId || !secret || rest.length > 0) return null;
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) return null;
  return { sessionId, secret };
}

export async function createSession(userId: string, rememberMe: boolean, meta: RequestMeta) {
  const secret = generateToken();
  const session = await prisma.authSession.create({
    data: {
      userId,
      rememberMe,
      refreshTokenHash: sha256(secret),
      expiresAt: sessionExpiry(rememberMe),
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    },
  });
  return { session, refreshToken: `${session.id}.${secret}` };
}

export type RotationResult =
  | { status: 'rotated'; userId: string; sessionId: string; rememberMe: boolean; expiresAt: Date; refreshToken: string }
  | { status: 'grace'; userId: string; sessionId: string }
  | { status: 'invalid' }
  | { status: 'reused'; userId: string; sessionId: string };

/**
 * Validates a refresh token and rotates it. Presenting an outdated token outside the
 * grace window is treated as theft and revokes the whole session.
 */
export async function rotateSession(rawToken: string): Promise<RotationResult> {
  const parsed = parseRefreshToken(rawToken);
  if (!parsed) return { status: 'invalid' };

  const session = await prisma.authSession.findUnique({ where: { id: parsed.sessionId } });
  if (!session || session.revokedAt || session.expiresAt <= new Date()) return { status: 'invalid' };

  const presentedHash = sha256(parsed.secret);

  if (!safeEqualHex(presentedHash, session.refreshTokenHash)) {
    const withinGrace =
      session.previousTokenHash &&
      session.rotatedAt &&
      Date.now() - session.rotatedAt.getTime() < ROTATION_GRACE_MS &&
      safeEqualHex(presentedHash, session.previousTokenHash);
    if (withinGrace) return { status: 'grace', userId: session.userId, sessionId: session.id };

    await revokeSession(session.id, SessionRevocationReason.TOKEN_REUSE);
    return { status: 'reused', userId: session.userId, sessionId: session.id };
  }

  const newSecret = generateToken();
  const now = new Date();
  // Remember-me sessions slide (inactivity expiry); normal sessions keep their absolute expiry.
  const expiresAt = session.rememberMe ? sessionExpiry(true, now) : session.expiresAt;

  // Conditional update guards against two concurrent rotations of the same token.
  const updated = await prisma.authSession.updateMany({
    where: { id: session.id, refreshTokenHash: session.refreshTokenHash, revokedAt: null },
    data: {
      previousTokenHash: session.refreshTokenHash,
      refreshTokenHash: sha256(newSecret),
      rotatedAt: now,
      lastUsedAt: now,
      expiresAt,
    },
  });
  if (updated.count === 0) return { status: 'grace', userId: session.userId, sessionId: session.id };

  return {
    status: 'rotated',
    userId: session.userId,
    sessionId: session.id,
    rememberMe: session.rememberMe,
    expiresAt,
    refreshToken: `${session.id}.${newSecret}`,
  };
}

/** Finds the session a refresh token belongs to (current or just-rotated token). */
export async function findSessionByRefreshToken(rawToken: string) {
  const parsed = parseRefreshToken(rawToken);
  if (!parsed) return null;
  const session = await prisma.authSession.findUnique({ where: { id: parsed.sessionId } });
  if (!session) return null;
  const hash = sha256(parsed.secret);
  const matches =
    safeEqualHex(hash, session.refreshTokenHash) ||
    (session.previousTokenHash !== null && safeEqualHex(hash, session.previousTokenHash));
  return matches ? session : null;
}

export async function revokeSession(sessionId: string, reason: string, db: TransactionClient | typeof prisma = prisma) {
  await db.authSession.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: { revokedAt: new Date(), revokedReason: reason },
  });
}

export async function revokeAllUserSessions(
  userId: string,
  reason: string,
  options: { exceptSessionId?: string; db?: TransactionClient | typeof prisma } = {},
) {
  const db = options.db ?? prisma;
  const result = await db.authSession.updateMany({
    where: {
      userId,
      revokedAt: null,
      ...(options.exceptSessionId ? { id: { not: options.exceptSessionId } } : {}),
    },
    data: { revokedAt: new Date(), revokedReason: reason },
  });
  return result.count;
}

function baseCookieOptions(): CookieOptions {
  return { httpOnly: true, secure: isProduction, sameSite: 'strict', path: REFRESH_COOKIE_PATH };
}

/** Remember-me => persistent cookie; otherwise a browser-session cookie. */
export function setRefreshCookie(res: Response, token: string, rememberMe: boolean, expiresAt: Date) {
  res.cookie(REFRESH_COOKIE_NAME, token, {
    ...baseCookieOptions(),
    ...(rememberMe ? { expires: expiresAt } : {}),
  });
}

export function clearRefreshCookie(res: Response) {
  res.clearCookie(REFRESH_COOKIE_NAME, baseCookieOptions());
}
