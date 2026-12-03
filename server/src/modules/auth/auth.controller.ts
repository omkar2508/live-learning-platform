import type { Request, Response } from 'express';
import { requestMeta, requireAuth } from '../../common/request-meta.js';
import * as authService from './auth.service.js';
import { clearRefreshCookie, REFRESH_COOKIE_NAME, setRefreshCookie } from './session.service.js';

function refreshCookie(req: Request): string | undefined {
  const value: unknown = req.cookies?.[REFRESH_COOKIE_NAME];
  return typeof value === 'string' ? value : undefined;
}

export async function login(req: Request, res: Response) {
  const { session, ...result } = await authService.login(req.body, requestMeta(req));
  setRefreshCookie(res, session.refreshToken, session.rememberMe, session.expiresAt);
  res.json({ data: result });
}

export async function refresh(req: Request, res: Response) {
  try {
    const { refresh: rotated, ...result } = await authService.refresh(refreshCookie(req), requestMeta(req));
    if (rotated) setRefreshCookie(res, rotated.refreshToken, rotated.rememberMe, rotated.expiresAt);
    res.json({ data: result });
  } catch (err) {
    clearRefreshCookie(res);
    throw err;
  }
}

export async function logout(req: Request, res: Response) {
  await authService.logout(refreshCookie(req), requestMeta(req));
  clearRefreshCookie(res);
  res.status(204).end();
}

export async function me(req: Request, res: Response) {
  res.json({ data: { user: await authService.getCurrentUser(requireAuth(req)) } });
}

export async function changePassword(req: Request, res: Response) {
  const result = await authService.changePassword(requireAuth(req), req.body, requestMeta(req));
  res.json({ data: { message: 'Password changed successfully', ...result } });
}

export async function forgotPassword(req: Request, res: Response) {
  await authService.forgotPassword(req.body, requestMeta(req));
  res.status(202).json({
    data: {
      message:
        'If this account has a verified email address, a reset link has been sent. Otherwise, please contact the administrator to reset your password.',
    },
  });
}

export async function resetPassword(req: Request, res: Response) {
  await authService.resetPassword(req.body, requestMeta(req));
  res.json({ data: { message: 'Password has been reset. Please sign in with your new password.' } });
}
