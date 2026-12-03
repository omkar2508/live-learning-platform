import type { Request, Response } from 'express';
import { requestMeta, requireAuth } from '../../common/request-meta.js';
import * as profilesService from './profiles.service.js';

export async function getMe(req: Request, res: Response) {
  res.json({ data: await profilesService.getMyProfile(requireAuth(req)) });
}

export async function updateMe(req: Request, res: Response) {
  res.json({ data: await profilesService.updateMyProfile(requireAuth(req), req.body, requestMeta(req)) });
}
