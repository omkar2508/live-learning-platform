import type { Request } from 'express';

export interface RequestMeta {
  ipAddress: string | null;
  userAgent: string | null;
}

export function requestMeta(req: Request): RequestMeta {
  return {
    ipAddress: req.ip?.slice(0, 64) ?? null,
    userAgent: req.get('user-agent')?.slice(0, 512) ?? null,
  };
}

/** Returns req.auth or throws; use only behind authenticate(). */
export function requireAuth(req: Request) {
  if (!req.auth) throw new Error('requireAuth called on an unauthenticated route');
  return req.auth;
}
