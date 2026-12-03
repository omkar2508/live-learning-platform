import { Router } from 'express';
import { Permission } from '../../common/rbac/permissions.js';
import { uuidParamSchema } from '../../common/validation.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { requirePermissions } from '../../middlewares/authorize.js';
import { validate } from '../../middlewares/validate.js';
import * as batchesController from '../batches/batches.controller.js';
import * as controller from './enrollments.controller.js';
import { enrollmentPackages } from '../packages/packages.service.js';
import { requireAuth } from '../../common/request-meta.js';
import {
  assignTeacherSchema,
  dismissRecommendationSchema,
  endAssignmentSchema,
  enrollmentAssignmentParamsSchema,
  enrollmentRecommendationParamsSchema,
  enrollmentStatusSchema,
  recommendTeacherSchema,
  updateEnrollmentSchema,
} from './enrollments.schemas.js';

/**
 * Enrollment reads are policy-scoped (Sub-Teachers: only enrollments they currently teach;
 * students: their own). Assignment changes are Admin-only; Main Teachers may only recommend.
 */
export function enrollmentsRoutes() {
  const router = Router();
  router.use(authenticate());
  const id = validate({ params: uuidParamSchema });
  const manageEnrollments = requirePermissions(Permission.ENROLLMENTS_MANAGE);
  const manageAssignments = requirePermissions(Permission.ASSIGNMENTS_MANAGE);

  router.get('/:id', id, controller.getById);
  router.patch('/:id', manageEnrollments, validate({ params: uuidParamSchema, body: updateEnrollmentSchema }), controller.update);
  router.patch('/:id/status', manageEnrollments, validate({ params: uuidParamSchema, body: enrollmentStatusSchema }), controller.updateStatus);

  router.get('/:id/packages', id, async (req, res) => {
    res.json({ data: await enrollmentPackages(requireAuth(req), (req.params as { id: string }).id) });
  });
  router.get('/:id/batch-history', id, batchesController.enrollmentBatchHistory);
  router.get('/:id/teacher-assignments', id, controller.listAssignments);
  router.get('/:id/teacher-assignments/current', id, controller.currentAssignment);
  router.post('/:id/teacher-assignments', manageAssignments, validate({ params: uuidParamSchema, body: assignTeacherSchema }), controller.assign);
  router.post(
    '/:id/teacher-assignments/:assignmentId/end',
    manageAssignments,
    validate({ params: enrollmentAssignmentParamsSchema, body: endAssignmentSchema }),
    controller.endAssignment,
  );

  // Visible to the people who act on them: Admin (resolves) and Main Teacher (recommends).
  router.get('/:id/recommendations', requirePermissions(Permission.TEACHERS_READ), id, controller.listRecommendations);
  router.post(
    '/:id/recommendations',
    requirePermissions(Permission.ASSIGNMENTS_RECOMMEND),
    validate({ params: uuidParamSchema, body: recommendTeacherSchema }),
    controller.recommend,
  );
  router.post(
    '/:id/recommendations/:recommendationId/dismiss',
    manageAssignments,
    validate({ params: enrollmentRecommendationParamsSchema, body: dismissRecommendationSchema }),
    controller.dismissRecommendation,
  );

  return router;
}
