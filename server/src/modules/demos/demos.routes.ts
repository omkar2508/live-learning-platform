import { Router } from 'express';
import { Permission } from '../../common/rbac/permissions.js';
import { uuidParamSchema } from '../../common/validation.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { requirePermissions } from '../../middlewares/authorize.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './demos.controller.js';
import {
  createBookingSchema,
  createDemoSlotSchema,
  createEvaluationSchema,
  demoSlotStatusSchema,
  listBookingsQuerySchema,
  listDemoSlotsQuerySchema,
  updateBookingSchema,
  updateDemoSlotSchema,
} from './demos.schemas.js';

/** Demo slots: Admin manages; Main Teachers read the slots they conduct (scoped in the service). */
export function demoSlotsRoutes() {
  const router = Router();
  router.use(authenticate(), requirePermissions(Permission.DEMOS_READ));
  const manage = requirePermissions(Permission.DEMOS_MANAGE);

  router.get('/', validate({ query: listDemoSlotsQuerySchema }), controller.listSlots);
  router.post('/', manage, validate({ body: createDemoSlotSchema }), controller.createSlot);
  router.get('/:id', validate({ params: uuidParamSchema }), controller.getSlot);
  router.patch('/:id', manage, validate({ params: uuidParamSchema, body: updateDemoSlotSchema }), controller.updateSlot);
  router.patch('/:id/status', manage, validate({ params: uuidParamSchema, body: demoSlotStatusSchema }), controller.updateSlotStatus);
  return router;
}

/**
 * Bookings: Admin books/cancels; the slot's Main Teacher can read them, mark attendance
 * and submit the (single, immutable) evaluation. Students never book in V1.
 */
export function demoBookingsRoutes() {
  const router = Router();
  router.use(authenticate(), requirePermissions(Permission.DEMOS_READ));

  router.get('/', validate({ query: listBookingsQuerySchema }), controller.listBookings);
  router.post('/', requirePermissions(Permission.DEMOS_MANAGE), validate({ body: createBookingSchema }), controller.createBooking);
  router.get('/:id', validate({ params: uuidParamSchema }), controller.getBooking);
  router.patch('/:id', validate({ params: uuidParamSchema, body: updateBookingSchema }), controller.updateBooking);
  router.get('/:id/evaluation', validate({ params: uuidParamSchema }), controller.getEvaluation);
  router.post(
    '/:id/evaluation',
    requirePermissions(Permission.DEMOS_EVALUATE),
    validate({ params: uuidParamSchema, body: createEvaluationSchema }),
    controller.createEvaluation,
  );
  return router;
}
