import type { Request, Response } from 'express';
import { requestMeta, requireAuth } from '../../common/request-meta.js';
import type { ListSkillsQuery } from './skills.schemas.js';
import * as skillsService from './skills.service.js';

type IdParams = { id: string };

export async function list(req: Request, res: Response) {
  const data = await skillsService.listSkills(req.query as unknown as ListSkillsQuery);
  res.json({ data, meta: { total: data.length } });
}

export async function create(req: Request, res: Response) {
  res.status(201).json({ data: await skillsService.createSkill(requireAuth(req), req.body, requestMeta(req)) });
}

export async function update(req: Request<IdParams>, res: Response) {
  res.json({ data: await skillsService.updateSkill(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}

export async function updateStatus(req: Request<IdParams>, res: Response) {
  res.json({ data: await skillsService.setSkillStatus(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}
