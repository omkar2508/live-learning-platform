import { AttendanceStatus } from '@prisma/client';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { paginationQueryShape } from '../../common/pagination.js';
import { Permission } from '../../common/rbac/permissions.js';
import { requestMeta, requireAuth } from '../../common/request-meta.js';
import { instantSchema, reasonSchema, uuidParamSchema } from '../../common/validation.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { requirePermissions } from '../../middlewares/authorize.js';
import { validate } from '../../middlewares/validate.js';
import * as attendance from './attendance.service.js';

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

export const draftEntrySchema = z.object({
  enrollmentId: z.uuid(),
  status: z.enum(AttendanceStatus),
  notifiedAt: instantSchema.nullable().optional(),
  cancellationReason: optionalText(500),
  notes: optionalText(1000),
});

export const markAttendanceSchema = z.object({
  entries: z
    .array(draftEntrySchema)
    .min(1)
    .max(200)
    .refine((list) => new Set(list.map((e) => e.enrollmentId)).size === list.length, 'Each student may appear once'),
});

export const markAllSchema = z.object({
  status: z.enum([AttendanceStatus.ATTENDED, AttendanceStatus.NO_SHOW, AttendanceStatus.TEACHER_CANCELLED]),
});

const overrideSchema = z.object({ attendanceId: z.uuid(), chargeUnits: z.number().int().min(0).max(10), reason: reasonSchema });
export const finalizeSchema = z.object({
  overrides: z
    .array(overrideSchema)
    .max(200)
    .default([])
    .refine((list) => new Set(list.map((o) => o.attendanceId)).size === list.length, 'One override per record'),
});

export const correctionSchema = z.object({
  status: z.enum(AttendanceStatus),
  notifiedAt: instantSchema.nullable().optional(),
  chargeUnits: z.number().int().min(0).max(10).optional(),
  reason: reasonSchema,
});

const booleanQuery = z.enum(['true', 'false']).transform((v) => v === 'true');

export const listAttendanceQuerySchema = z.object({
  ...paginationQueryShape,
  status: z.enum(AttendanceStatus).optional(),
  finalized: booleanQuery.optional(),
  from: instantSchema.optional(),
  to: instantSchema.optional(),
  batchId: z.uuid().optional(),
  studentProfileId: z.uuid().optional(),
});

const pendingQuerySchema = z.object({ ...paginationQueryShape, overdueOnly: booleanQuery.optional() });
const studentQuerySchema = z.object({ ...paginationQueryShape, enrollmentId: z.uuid().optional() });

type IdReq = Request<{ id: string }>;
const q = <T>(req: Request) => req.query as unknown as T;

/** /attendance — dashboards, records and Admin corrections. Reads are scoped per role in the service. */
export function attendanceRoutes() {
  const router = Router();
  router.use(authenticate(), requirePermissions(Permission.ATTENDANCE_READ));
  const correct = requirePermissions(Permission.ATTENDANCE_CORRECT);

  router.get('/', validate({ query: listAttendanceQuerySchema }), async (req, res) => {
    res.json(await attendance.listAttendance(requireAuth(req), q(req)));
  });
  router.get('/summary', async (req, res) => {
    res.json({ data: await attendance.attendanceSummary(requireAuth(req)) });
  });
  router.get('/pending-sessions', validate({ query: pendingQuerySchema }), async (req, res) => {
    res.json(await attendance.pendingSessions(requireAuth(req), q(req)));
  });
  router.get('/:id', validate({ params: uuidParamSchema }), async (req: IdReq, res: Response) => {
    res.json({ data: await attendance.getAttendance(requireAuth(req), req.params.id) });
  });
  router.post('/:id/corrections/preview', correct, validate({ params: uuidParamSchema, body: correctionSchema }), async (req: IdReq, res: Response) => {
    res.json({ data: await attendance.correctionPreview(requireAuth(req), req.params.id, req.body) });
  });
  router.post('/:id/corrections', correct, validate({ params: uuidParamSchema, body: correctionSchema }), async (req: IdReq, res: Response) => {
    res.status(201).json({ data: await attendance.correctAttendance(requireAuth(req), req.params.id, req.body, requestMeta(req)) });
  });
  return router;
}

/** Mounted on /class-sessions: session-level attendance (draft by the conducting teacher, finalize by Admin). */
export function sessionAttendanceRoutes() {
  const router = Router();
  const read = requirePermissions(Permission.ATTENDANCE_READ);
  const draft = requirePermissions(Permission.ATTENDANCE_DRAFT);
  const finalize = requirePermissions(Permission.ATTENDANCE_FINALIZE);

  router.get('/:id/attendance', read, validate({ params: uuidParamSchema }), async (req: IdReq, res: Response) => {
    res.json({ data: await attendance.getSessionAttendance(requireAuth(req), req.params.id) });
  });
  router.put('/:id/attendance', draft, validate({ params: uuidParamSchema, body: markAttendanceSchema }), async (req: IdReq, res: Response) => {
    res.json({ data: await attendance.markAttendance(requireAuth(req), req.params.id, req.body.entries, requestMeta(req)) });
  });
  router.post('/:id/attendance/mark-all', draft, validate({ params: uuidParamSchema, body: markAllSchema }), async (req: IdReq, res: Response) => {
    res.json({ data: await attendance.markAllUnmarked(requireAuth(req), req.params.id, req.body.status, requestMeta(req)) });
  });
  router.post('/:id/attendance/finalize/preview', finalize, validate({ params: uuidParamSchema, body: finalizeSchema }), async (req: IdReq, res: Response) => {
    res.json({ data: await attendance.finalizationPreview(requireAuth(req), req.params.id, req.body.overrides) });
  });
  router.post('/:id/attendance/finalize', finalize, validate({ params: uuidParamSchema, body: finalizeSchema }), async (req: IdReq, res: Response) => {
    res.json({ data: await attendance.finalizeSession(requireAuth(req), req.params.id, req.body.overrides, requestMeta(req)) });
  });
  return router;
}

/** Mounted on /students: GET /students/:id/attendance. */
export async function studentAttendanceHandler(req: IdReq, res: Response) {
  res.json(await attendance.studentAttendance(requireAuth(req), req.params.id, q(req)));
}
export const studentAttendanceValidation = validate({ params: uuidParamSchema, query: studentQuerySchema });
