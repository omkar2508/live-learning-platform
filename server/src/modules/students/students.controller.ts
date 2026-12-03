import type { Request, Response } from 'express';
import { requestMeta, requireAuth } from '../../common/request-meta.js';
import type { ListStudentsQuery } from './students.schemas.js';
import * as studentsService from './students.service.js';

type IdParams = { id: string };
type GuardianParams = { id: string; guardianId: string };
type DocumentParams = { id: string; documentId: string };

export async function list(req: Request, res: Response) {
  res.json(await studentsService.listStudents(requireAuth(req), req.query as unknown as ListStudentsQuery));
}

export async function getById(req: Request<IdParams>, res: Response) {
  res.json({ data: await studentsService.getStudent(requireAuth(req), req.params.id) });
}

export async function create(req: Request, res: Response) {
  res.status(201).json({ data: await studentsService.createStudent(requireAuth(req), req.body, requestMeta(req)) });
}

export async function update(req: Request<IdParams>, res: Response) {
  res.json({ data: await studentsService.updateStudent(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}

export async function updateStatus(req: Request<IdParams>, res: Response) {
  res.json({ data: await studentsService.setStudentStatus(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}

export async function getEmergencyContacts(req: Request<IdParams>, res: Response) {
  res.json({ data: await studentsService.getEmergencyContacts(requireAuth(req), req.params.id) });
}

export async function putEmergencyContacts(req: Request<IdParams>, res: Response) {
  const data = await studentsService.replaceEmergencyContacts(requireAuth(req), req.params.id, req.body.emergencyContacts, requestMeta(req));
  res.json({ data });
}

export async function listGuardians(req: Request<IdParams>, res: Response) {
  const { includeInactive } = req.query as unknown as { includeInactive: boolean };
  res.json({ data: await studentsService.listGuardians(requireAuth(req), req.params.id, includeInactive) });
}

export async function addGuardian(req: Request<IdParams>, res: Response) {
  res.status(201).json({ data: await studentsService.addGuardian(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}

export async function updateGuardian(req: Request<GuardianParams>, res: Response) {
  const data = await studentsService.updateGuardian(requireAuth(req), req.params.id, req.params.guardianId, req.body, requestMeta(req));
  res.json({ data });
}

export async function deactivateGuardian(req: Request<GuardianParams>, res: Response) {
  const data = await studentsService.deactivateGuardian(
    requireAuth(req),
    req.params.id,
    req.params.guardianId,
    req.body?.reason,
    requestMeta(req),
  );
  res.json({ data });
}

export async function listDocuments(req: Request<IdParams>, res: Response) {
  res.json({ data: await studentsService.listDocuments(requireAuth(req), req.params.id) });
}

export async function uploadDocument(req: Request<IdParams>, res: Response) {
  const data = await studentsService.uploadDocument(requireAuth(req), req.params.id, req.body.documentType, req.file, requestMeta(req));
  res.status(201).json({ data });
}

export async function downloadDocument(req: Request<DocumentParams>, res: Response) {
  await studentsService.downloadDocument(requireAuth(req), req.params.id, req.params.documentId, res, requestMeta(req));
}

export async function revokeDocument(req: Request<DocumentParams>, res: Response) {
  const data = await studentsService.revokeDocument(requireAuth(req), req.params.id, req.params.documentId, req.body.reason, requestMeta(req));
  res.json({ data });
}

export async function uploadPhoto(req: Request<IdParams>, res: Response) {
  res.json({ data: await studentsService.setStudentPhoto(requireAuth(req), req.params.id, req.file, requestMeta(req)) });
}

export async function getPhoto(req: Request<IdParams>, res: Response) {
  await studentsService.sendStudentPhoto(requireAuth(req), req.params.id, res);
}
