import type { Request, Response } from 'express';
import { requestMeta, requireAuth } from '../../common/request-meta.js';
import type { ListSessionsQuery } from './scheduling.schemas.js';
import * as schedules from './schedules.service.js';
import * as sessions from './sessions.service.js';

type IdParams = { id: string };

export async function changeSchedule(req: Request<IdParams>, res: Response) {
  res.json({ data: await schedules.changeSchedule(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}
export async function endSchedule(req: Request<IdParams>, res: Response) {
  res.json({ data: await schedules.endSchedule(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}

export async function listSessions(req: Request, res: Response) {
  res.json(await sessions.listSessions(requireAuth(req), req.query as unknown as ListSessionsQuery));
}
export async function getSession(req: Request<IdParams>, res: Response) {
  res.json({ data: await sessions.getSession(requireAuth(req), req.params.id) });
}
export async function substitute(req: Request<IdParams>, res: Response) {
  res.json({ data: await sessions.assignSubstitute(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}
export async function reschedule(req: Request<IdParams>, res: Response) {
  res.status(201).json({ data: await sessions.rescheduleSession(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}
export async function cancel(req: Request<IdParams>, res: Response) {
  res.json({ data: await sessions.cancelSession(requireAuth(req), req.params.id, req.body.reason, requestMeta(req)) });
}
export async function meeting(req: Request<IdParams>, res: Response) {
  res.json({ data: await sessions.updateMeeting(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}
export async function join(req: Request<IdParams>, res: Response) {
  res.json({ data: await sessions.joinSession(requireAuth(req), req.params.id) });
}
