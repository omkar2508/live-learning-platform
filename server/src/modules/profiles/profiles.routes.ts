import { Router } from 'express';
import { Permission } from '../../common/rbac/permissions.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { requirePermissions } from '../../middlewares/authorize.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './profiles.controller.js';
import { updateMyProfileSchema } from './profiles.schemas.js';

export function profilesRoutes() {
  const router = Router();
  router.use(authenticate());

  router.get('/me', requirePermissions(Permission.PROFILE_READ_OWN), controller.getMe);
  router.patch(
    '/me',
    requirePermissions(Permission.PROFILE_UPDATE_OWN),
    validate({ body: updateMyProfileSchema }),
    controller.updateMe,
  );

  return router;
}
