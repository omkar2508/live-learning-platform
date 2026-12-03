import { Router } from 'express';
import { Permission } from '../../common/rbac/permissions.js';
import { uuidParamSchema } from '../../common/validation.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { requirePermissions } from '../../middlewares/authorize.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './users.controller.js';
import { createUserSchema, listUsersQuerySchema, updateStatusSchema, updateUserSchema } from './users.schemas.js';

export function usersRoutes() {
  const router = Router();
  router.use(authenticate());

  router.get('/', requirePermissions(Permission.USERS_READ), validate({ query: listUsersQuerySchema }), controller.list);
  // No route-level permission: userPolicy.canView decides (self, admin, or main teacher scope).
  router.get('/:id', validate({ params: uuidParamSchema }), controller.getById);
  router.post(
    '/',
    requirePermissions(Permission.USERS_CREATE, Permission.USERS_ASSIGN_ROLES),
    validate({ body: createUserSchema }),
    controller.create,
  );
  router.patch(
    '/:id',
    requirePermissions(Permission.USERS_UPDATE),
    validate({ params: uuidParamSchema, body: updateUserSchema }),
    (req, _res, next) => {
      // Changing roles needs its own permission, in case USERS_UPDATE is ever granted more widely.
      if (req.body.roles !== undefined) return requirePermissions(Permission.USERS_ASSIGN_ROLES)(req, _res, next);
      next();
    },
    controller.update,
  );
  router.patch(
    '/:id/status',
    requirePermissions(Permission.USERS_UPDATE_STATUS),
    validate({ params: uuidParamSchema, body: updateStatusSchema }),
    controller.updateStatus,
  );
  router.post(
    '/:id/reset-password',
    requirePermissions(Permission.USERS_RESET_PASSWORD),
    validate({ params: uuidParamSchema }),
    controller.resetPassword,
  );

  return router;
}
