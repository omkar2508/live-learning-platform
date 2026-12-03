import type { Request, Response } from 'express';
import { requestMeta, requireAuth } from '../../common/request-meta.js';
import { convertLead } from './conversion.service.js';
import type { ListLeadsQuery } from './leads.schemas.js';
import * as leadsService from './leads.service.js';

type IdParams = { id: string };

export async function listSources(req: Request, res: Response) {
  const includeInactive = req.query.includeInactive === 'true' && requireAuth(req).roles.includes('ADMIN');
  res.json({ data: await leadsService.listLeadSources(includeInactive) });
}
export async function createSource(req: Request, res: Response) {
  res.status(201).json({ data: await leadsService.createLeadSource(requireAuth(req), req.body, requestMeta(req)) });
}
export async function updateSource(req: Request<IdParams>, res: Response) {
  res.json({ data: await leadsService.updateLeadSource(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}

export async function list(req: Request, res: Response) {
  res.json(await leadsService.listLeads(req.query as unknown as ListLeadsQuery));
}
export async function summary(_req: Request, res: Response) {
  res.json({ data: await leadsService.leadSummary() });
}
export async function getById(req: Request<IdParams>, res: Response) {
  res.json({ data: await leadsService.getLead(req.params.id) });
}
export async function create(req: Request, res: Response) {
  res.status(201).json({ data: await leadsService.createLead(requireAuth(req), req.body, requestMeta(req)) });
}
export async function update(req: Request<IdParams>, res: Response) {
  res.json({ data: await leadsService.updateLead(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}
export async function updateStatus(req: Request<IdParams>, res: Response) {
  res.json({ data: await leadsService.setLeadStatus(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}
export async function listInteractions(req: Request<IdParams>, res: Response) {
  res.json({ data: await leadsService.listInteractions(req.params.id) });
}
export async function createInteraction(req: Request<IdParams>, res: Response) {
  res.status(201).json({ data: await leadsService.recordInteraction(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}
export async function convert(req: Request<IdParams>, res: Response) {
  res.status(201).json({ data: await convertLead(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}
