import { Router } from 'express';
import { Permission } from '../../common/rbac/permissions.js';
import { uuidParamSchema } from '../../common/validation.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { requirePermissions } from '../../middlewares/authorize.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './scheduling.controller.js';
import { sessionAttendanceRoutes } from '../attendance/attendance.routes.js';
import {
  cancelSessionSchema,
  changeScheduleSchema,
  endScheduleSchema,
  listSessionsQuerySchema,
  meetingSchema,
  rescheduleSchema,
  substituteSchema,
} from './scheduling.schemas.js';

export function batchSchedulesRoutes() {
  const router = Router();
  router.use(authenticate(), requirePermissions(Permission.BATCHES_MANAGE));
  router.patch('/:id', validate({ params: uuidParamSchema, body: changeScheduleSchema }), controller.changeSchedule);
  router.patch('/:id/end', validate({ params: uuidParamSchema, body: endScheduleSchema }), controller.endSchedule);
  return router;
}

/**
 * Sessions: reads and Join are relationship-scoped (sessionPolicy) — students and
 * ad-hoc substitutes only reach their own sessions. Every change is Admin-only.
 */
export function classSessionsRoutes() {
  const router = Router();
  router.use(authenticate(), requirePermissions(Permission.SESSIONS_READ));
  const manage = requirePermissions(Permission.SESSIONS_MANAGE);
  const id = validate({ params: uuidParamSchema });

  router.get('/', validate({ query: listSessionsQuerySchema }), controller.listSessions);
  router.get('/:id', id, controller.getSession);
  router.post('/:id/join', id, controller.join);
  router.post('/:id/substitute', manage, validate({ params: uuidParamSchema, body: substituteSchema }), controller.substitute);
  router.post('/:id/reschedule', manage, validate({ params: uuidParamSchema, body: rescheduleSchema }), controller.reschedule);
  router.post('/:id/cancel', manage, validate({ params: uuidParamSchema, body: cancelSessionSchema }), controller.cancel);
  router.patch('/:id/meeting', manage, validate({ params: uuidParamSchema, body: meetingSchema }), controller.meeting);
  router.use(sessionAttendanceRoutes());
  return router;
}
