import type { Request, Response } from 'express';
import { requestMeta, requireAuth } from '../../common/request-meta.js';
import type { ListUsersQuery } from './users.schemas.js';
import * as usersService from './users.service.js';

type IdParams = { id: string };

export async function list(req: Request, res: Response) {
  res.json(await usersService.listUsers(requireAuth(req), req.query as unknown as ListUsersQuery));
}

export async function getById(req: Request<IdParams>, res: Response) {
  res.json({ data: await usersService.getUser(requireAuth(req), req.params.id) });
}

export async function create(req: Request, res: Response) {
  const result = await usersService.createUser(requireAuth(req), req.body, requestMeta(req));
  res.status(201).json({ data: result });
}

export async function update(req: Request<IdParams>, res: Response) {
  res.json({ data: await usersService.updateUser(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}

export async function updateStatus(req: Request<IdParams>, res: Response) {
  res.json({ data: await usersService.updateStatus(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}

export async function resetPassword(req: Request<IdParams>, res: Response) {
  res.json({ data: await usersService.adminResetPassword(requireAuth(req), req.params.id, requestMeta(req)) });
}
