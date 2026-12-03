import type { Request, Response } from 'express';
import type { PageQuery } from '../../common/pagination.js';
import { requestMeta, requireAuth } from '../../common/request-meta.js';
import * as assignmentsService from '../assignments/assignments.service.js';
import type { ListTeachersQuery } from './teachers.schemas.js';
import * as teachersService from './teachers.service.js';

type IdParams = { id: string };
type SkillParams = { id: string; skillId: string };

export async function list(req: Request, res: Response) {
  res.json(await teachersService.listTeachers(req.query as unknown as ListTeachersQuery));
}

export async function getById(req: Request<IdParams>, res: Response) {
  res.json({ data: await teachersService.getTeacher(requireAuth(req), req.params.id) });
}

export async function create(req: Request, res: Response) {
  res.status(201).json({ data: await teachersService.createTeacher(requireAuth(req), req.body, requestMeta(req)) });
}

export async function update(req: Request<IdParams>, res: Response) {
  res.json({ data: await teachersService.updateTeacher(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}

export async function updateStatus(req: Request<IdParams>, res: Response) {
  res.json({ data: await teachersService.setTeacherStatus(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}

export async function listSkills(req: Request<IdParams>, res: Response) {
  res.json({ data: await teachersService.listTeacherSkills(requireAuth(req), req.params.id) });
}

export async function addSkill(req: Request<IdParams>, res: Response) {
  res.status(201).json({ data: await teachersService.addTeacherSkill(requireAuth(req), req.params.id, req.body.skillId, requestMeta(req)) });
}

export async function removeSkill(req: Request<SkillParams>, res: Response) {
  res.json({ data: await teachersService.removeTeacherSkill(requireAuth(req), req.params.id, req.params.skillId, requestMeta(req)) });
}

export async function listAssignments(req: Request<IdParams>, res: Response) {
  const query = req.query as unknown as PageQuery & { status: 'current' | 'ended' | 'all' };
  res.json(await assignmentsService.listTeacherAssignments(requireAuth(req), req.params.id, query));
}

export async function uploadPhoto(req: Request<IdParams>, res: Response) {
  res.json({ data: await teachersService.setTeacherPhoto(requireAuth(req), req.params.id, req.file, requestMeta(req)) });
}

export async function getPhoto(req: Request<IdParams>, res: Response) {
  await teachersService.sendTeacherPhoto(requireAuth(req), req.params.id, res);
}
