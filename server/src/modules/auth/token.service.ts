import jwt from 'jsonwebtoken';
import { AppError } from '../../common/errors.js';
import { env } from '../../config/env.js';

const ISSUER = 'llp-api';
const AUDIENCE = 'llp-web';

export interface AccessTokenClaims {
  sub: string; // user id
  sid: string; // session id
}

/** Short-lived access token. Contains ids only — roles are re-read from the DB per request. */
export function signAccessToken(claims: AccessTokenClaims): string {
  return jwt.sign({ sid: claims.sid }, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    subject: claims.sub,
    issuer: ISSUER,
    audience: AUDIENCE,
    expiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
  });
}

export function verifyAccessToken(token: string): AccessTokenClaims {
  try {
    const payload = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      algorithms: ['HS256'],
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    if (typeof payload === 'string' || typeof payload.sub !== 'string' || typeof payload.sid !== 'string') {
      throw new Error('Malformed token payload');
    }
    return { sub: payload.sub, sid: payload.sid };
  } catch {
    throw AppError.unauthenticated('Invalid or expired access token');
  }
}
