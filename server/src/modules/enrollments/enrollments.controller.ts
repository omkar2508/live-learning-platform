import type { Request, Response } from 'express';
import { requestMeta, requireAuth } from '../../common/request-meta.js';
import * as assignmentsService from '../assignments/assignments.service.js';
import * as enrollmentsService from './enrollments.service.js';

type IdParams = { id: string };
type AssignmentParams = { id: string; assignmentId: string };
type RecommendationParams = { id: string; recommendationId: string };

// Mounted under /students/:id/enrollments
export async function listForStudent(req: Request<IdParams>, res: Response) {
  res.json({ data: await enrollmentsService.listStudentEnrollments(requireAuth(req), req.params.id) });
}

export async function createForStudent(req: Request<IdParams>, res: Response) {
  const data = await enrollmentsService.createEnrollment(requireAuth(req), req.params.id, req.body, requestMeta(req));
  res.status(201).json({ data });
}

// Mounted under /enrollments
export async function getById(req: Request<IdParams>, res: Response) {
  res.json({ data: await enrollmentsService.getEnrollment(requireAuth(req), req.params.id) });
}

export async function update(req: Request<IdParams>, res: Response) {
  res.json({ data: await enrollmentsService.updateEnrollment(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}

export async function updateStatus(req: Request<IdParams>, res: Response) {
  res.json({ data: await enrollmentsService.setEnrollmentStatus(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}

export async function listAssignments(req: Request<IdParams>, res: Response) {
  res.json({ data: await assignmentsService.listEnrollmentAssignments(requireAuth(req), req.params.id) });
}

export async function currentAssignment(req: Request<IdParams>, res: Response) {
  res.json({ data: await assignmentsService.getCurrentAssignment(requireAuth(req), req.params.id) });
}

export async function assign(req: Request<IdParams>, res: Response) {
  res.status(201).json({ data: await assignmentsService.assignTeacher(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}

export async function endAssignment(req: Request<AssignmentParams>, res: Response) {
  const data = await assignmentsService.endAssignment(requireAuth(req), req.params.id, req.params.assignmentId, req.body?.reason, requestMeta(req));
  res.json({ data });
}

export async function listRecommendations(req: Request<IdParams>, res: Response) {
  res.json({ data: await assignmentsService.listRecommendations(req.params.id) });
}

export async function recommend(req: Request<IdParams>, res: Response) {
  res.status(201).json({ data: await assignmentsService.recommendTeacher(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
}

export async function dismissRecommendation(req: Request<RecommendationParams>, res: Response) {
  const data = await assignmentsService.dismissRecommendation(
    requireAuth(req),
    req.params.id,
    req.params.recommendationId,
    req.body?.note,
    requestMeta(req),
  );
  res.json({ data });
}
