import { Router } from 'express';
import { Permission } from '../../common/rbac/permissions.js';
import { uuidParamSchema } from '../../common/validation.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { requirePermissions } from '../../middlewares/authorize.js';
import { validate } from '../../middlewares/validate.js';
import { createScheduleSchema, makeUpSchema } from '../scheduling/scheduling.schemas.js';
import * as controller from './batches.controller.js';
import {
  addMemberSchema,
  addSubstituteSchema,
  batchStatusSchema,
  closeMemberSchema,
  createBatchSchema,
  listBatchesQuerySchema,
  listMembersQuerySchema,
  moveMemberSchema,
  substituteParamsSchema,
  updateBatchSchema,
} from './batches.schemas.js';

/** Reads are relationship-scoped (batchPolicy); every change is Admin-only. */
export function batchesRoutes() {
  const router = Router();
  router.use(authenticate(), requirePermissions(Permission.BATCHES_READ));
  const manage = requirePermissions(Permission.BATCHES_MANAGE);
  const id = validate({ params: uuidParamSchema });

  router.get('/', validate({ query: listBatchesQuerySchema }), controller.list);
  router.post('/', manage, validate({ body: createBatchSchema }), controller.create);
  router.get('/:id', id, controller.getById);
  router.patch('/:id', manage, validate({ params: uuidParamSchema, body: updateBatchSchema }), controller.update);
  router.patch('/:id/status', manage, validate({ params: uuidParamSchema, body: batchStatusSchema }), controller.updateStatus);

  router.get('/:id/members', validate({ params: uuidParamSchema, query: listMembersQuerySchema }), controller.listMembers);
  router.post('/:id/members', manage, validate({ params: uuidParamSchema, body: addMemberSchema }), controller.addMember);

  router.get('/:id/substitutes', id, controller.listSubstitutes);
  router.post('/:id/substitutes', manage, validate({ params: uuidParamSchema, body: addSubstituteSchema }), controller.addSubstitute);
  // Soft removal: the row is kept with removedAt, so the history survives.
  router.delete('/:id/substitutes/:substituteId', manage, validate({ params: substituteParamsSchema }), controller.removeSubstitute);

  router.get('/:id/schedules', id, controller.listSchedules);
  router.post('/:id/schedules', manage, validate({ params: uuidParamSchema, body: createScheduleSchema }), controller.createSchedule);
  router.post('/:id/generate-sessions', manage, id, controller.generateSessions);
  router.post('/:id/make-up-sessions', requirePermissions(Permission.SESSIONS_MANAGE), validate({ params: uuidParamSchema, body: makeUpSchema }), controller.createMakeUp);
  return router;
}

export function batchMembershipsRoutes() {
  const router = Router();
  router.use(authenticate(), requirePermissions(Permission.BATCHES_MANAGE));
  router.patch('/:id', validate({ params: uuidParamSchema, body: moveMemberSchema }), controller.moveMember);
  router.patch('/:id/close', validate({ params: uuidParamSchema, body: closeMemberSchema }), controller.closeMember);
  return router;
}
