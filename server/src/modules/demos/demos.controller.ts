import type { Request, Response } from 'express';
import { requestMeta, requireAuth } from '../../common/request-meta.js';
import type { ListBookingsQuery, ListDemoSlotsQuery } from './demos.schemas.js';
import * as demos from './demos.service.js';

type IdParams = { id: string };

export async function listSlots(req: Request, res: Response) {
  res.json(await demos.listDemoSlots(requireAuth(req), req.query as unknown as ListDemoSlotsQuery));
}
export async function getSlot(req: Request<IdParams>, res: Response) {
  res.json({ data: await demos.getDemoSlot(requireAuth(req), req.params.id) });
}
export async function createSlot(req: Request, res: Response) {
  res.status(201).json({ data: await demos.createDemoSlot(requireAuth(req), req.body, requestMeta(req)) });
}
export async function updateSlot(req: Request<IdParams>, res: Response) {
  res.json({ data: await demos.updateDemoSlot(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}
export async function updateSlotStatus(req: Request<IdParams>, res: Response) {
  res.json({ data: await demos.setDemoSlotStatus(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}

export async function listBookings(req: Request, res: Response) {
  res.json(await demos.listBookings(requireAuth(req), req.query as unknown as ListBookingsQuery));
}
export async function getBooking(req: Request<IdParams>, res: Response) {
  res.json({ data: await demos.getBooking(requireAuth(req), req.params.id) });
}
export async function createBooking(req: Request, res: Response) {
  res.status(201).json({ data: await demos.createBooking(requireAuth(req), req.body, requestMeta(req)) });
}
export async function updateBooking(req: Request<IdParams>, res: Response) {
  res.json({ data: await demos.updateBooking(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}
export async function getEvaluation(req: Request<IdParams>, res: Response) {
  res.json({ data: await demos.getEvaluation(requireAuth(req), req.params.id) });
}
export async function createEvaluation(req: Request<IdParams>, res: Response) {
  res.status(201).json({ data: await demos.createEvaluation(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}
