import type { Request, Response } from 'express';
import { requestMeta, requireAuth } from '../../common/request-meta.js';
import { resolveEnrollmentAccess } from '../enrollments/enrollments.service.js';
import * as schedules from '../scheduling/schedules.service.js';
import * as sessions from '../scheduling/sessions.service.js';
import type { ListBatchesQuery } from './batches.schemas.js';
import * as batches from './batches.service.js';

type IdParams = { id: string };

export async function list(req: Request, res: Response) {
  res.json(await batches.listBatches(requireAuth(req), req.query as unknown as ListBatchesQuery));
}
export async function getById(req: Request<IdParams>, res: Response) {
  res.json({ data: await batches.getBatch(requireAuth(req), req.params.id) });
}
export async function create(req: Request, res: Response) {
  res.status(201).json({ data: await batches.createBatch(requireAuth(req), req.body, requestMeta(req)) });
}
export async function update(req: Request<IdParams>, res: Response) {
  res.json({ data: await batches.updateBatch(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}
export async function updateStatus(req: Request<IdParams>, res: Response) {
  res.json({ data: await batches.setBatchStatus(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}

export async function listMembers(req: Request<IdParams>, res: Response) {
  const { status } = req.query as unknown as { status: 'active' | 'ended' | 'all' };
  res.json({ data: await batches.listMembers(requireAuth(req), req.params.id, status) });
}
export async function addMember(req: Request<IdParams>, res: Response) {
  res.status(201).json({ data: await batches.addMember(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}
export async function moveMember(req: Request<IdParams>, res: Response) {
  res.json({ data: await batches.moveMember(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}
export async function closeMember(req: Request<IdParams>, res: Response) {
  res.json({ data: await batches.closeMember(requireAuth(req), req.params.id, req.body.reason, requestMeta(req)) });
}
export async function enrollmentBatchHistory(req: Request<IdParams>, res: Response) {
  res.json({ data: await batches.enrollmentBatchHistory(requireAuth(req), req.params.id, resolveEnrollmentAccess) });
}

export async function listSubstitutes(req: Request<IdParams>, res: Response) {
  res.json({ data: await batches.listSubstitutes(requireAuth(req), req.params.id) });
}
export async function addSubstitute(req: Request<IdParams>, res: Response) {
  res.status(201).json({ data: await batches.addSubstitute(requireAuth(req), req.params.id, req.body.teacherProfileId, requestMeta(req)) });
}
export async function removeSubstitute(req: Request<{ id: string; substituteId: string }>, res: Response) {
  res.json({ data: await batches.removeSubstitute(requireAuth(req), req.params.id, req.params.substituteId, requestMeta(req)) });
}

export async function listSchedules(req: Request<IdParams>, res: Response) {
  res.json({ data: await schedules.listSchedules(requireAuth(req), req.params.id) });
}
export async function createSchedule(req: Request<IdParams>, res: Response) {
  res.status(201).json({ data: await schedules.createSchedule(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}
export async function generateSessions(req: Request<IdParams>, res: Response) {
  res.json({ data: await schedules.regenerateBatch(requireAuth(req), req.params.id, requestMeta(req)) });
}
export async function createMakeUp(req: Request<IdParams>, res: Response) {
  res.status(201).json({ data: await sessions.createMakeUp(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}
