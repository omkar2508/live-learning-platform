import { Router } from 'express';
import { Permission } from '../../common/rbac/permissions.js';
import { uuidParamSchema } from '../../common/validation.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { requirePermissions } from '../../middlewares/authorize.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './leads.controller.js';
import {
  convertLeadSchema,
  createInteractionSchema,
  createLeadSchema,
  createLeadSourceSchema,
  leadStatusSchema,
  listLeadsQuerySchema,
  updateLeadSchema,
  updateLeadSourceSchema,
} from './leads.schemas.js';

/** Leads are Admin-only (Main Teachers see only the leads booked into their own demos, via demo slots). */
export function leadsRoutes() {
  const router = Router();
  router.use(authenticate(), requirePermissions(Permission.LEADS_MANAGE));
  const id = validate({ params: uuidParamSchema });

  router.get('/', validate({ query: listLeadsQuerySchema }), controller.list);
  router.get('/summary', controller.summary);
  router.post('/', validate({ body: createLeadSchema }), controller.create);
  router.get('/:id', id, controller.getById);
  router.patch('/:id', validate({ params: uuidParamSchema, body: updateLeadSchema }), controller.update);
  router.patch('/:id/status', validate({ params: uuidParamSchema, body: leadStatusSchema }), controller.updateStatus);
  router.get('/:id/interactions', id, controller.listInteractions);
  router.post('/:id/interactions', validate({ params: uuidParamSchema, body: createInteractionSchema }), controller.createInteraction);
  router.post('/:id/convert', validate({ params: uuidParamSchema, body: convertLeadSchema }), controller.convert);
  return router;
}

/** Lead sources: readable by staff who manage leads; configurable by Admin. */
export function leadSourcesRoutes() {
  const router = Router();
  router.use(authenticate(), requirePermissions(Permission.LEADS_MANAGE));
  router.get('/', controller.listSources);
  router.post('/', validate({ body: createLeadSourceSchema }), controller.createSource);
  router.patch('/:id', validate({ params: uuidParamSchema, body: updateLeadSourceSchema }), controller.updateSource);
  return router;
}
