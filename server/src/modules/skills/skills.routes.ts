import { Router } from 'express';
import { Permission } from '../../common/rbac/permissions.js';
import { uuidParamSchema } from '../../common/validation.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { requirePermissions } from '../../middlewares/authorize.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './skills.controller.js';
import { createSkillSchema, listSkillsQuerySchema, skillStatusSchema, updateSkillSchema } from './skills.schemas.js';

/** Skills are a non-sensitive catalog: any signed-in user may read it; only Admin may change it. */
export function skillsRoutes() {
  const router = Router();
  router.use(authenticate());

  router.get('/', validate({ query: listSkillsQuerySchema }), controller.list);
  router.post('/', requirePermissions(Permission.SKILLS_MANAGE), validate({ body: createSkillSchema }), controller.create);
  router.patch(
    '/:id',
    requirePermissions(Permission.SKILLS_MANAGE),
    validate({ params: uuidParamSchema, body: updateSkillSchema }),
    controller.update,
  );
  router.patch(
    '/:id/status',
    requirePermissions(Permission.SKILLS_MANAGE),
    validate({ params: uuidParamSchema, body: skillStatusSchema }),
    controller.updateStatus,
  );

  return router;
}
