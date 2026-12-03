import { Router } from 'express';
import { Permission } from '../../common/rbac/permissions.js';
import { uuidParamSchema } from '../../common/validation.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { requirePermissions } from '../../middlewares/authorize.js';
import { singleFileUpload } from '../../middlewares/upload.js';
import { validate } from '../../middlewares/validate.js';
import { updateStatusSchema } from '../users/users.schemas.js';
import * as controller from './teachers.controller.js';
import {
  addTeacherSkillSchema,
  createTeacherSchema,
  listTeacherAssignmentsQuerySchema,
  listTeachersQuerySchema,
  teacherSkillParamsSchema,
  updateTeacherSchema,
} from './teachers.schemas.js';

/** Listing: Admin + Main Teacher. Single-teacher reads also allow the teacher themself (teacherPolicy). */
export function teachersRoutes() {
  const router = Router();
  router.use(authenticate());
  const manage = requirePermissions(Permission.TEACHERS_MANAGE);
  const id = validate({ params: uuidParamSchema });

  router.get('/', requirePermissions(Permission.TEACHERS_READ), validate({ query: listTeachersQuerySchema }), controller.list);
  router.post('/', manage, validate({ body: createTeacherSchema }), controller.create);
  router.get('/:id', id, controller.getById);
  router.patch('/:id', manage, validate({ params: uuidParamSchema, body: updateTeacherSchema }), controller.update);
  router.patch('/:id/status', manage, validate({ params: uuidParamSchema, body: updateStatusSchema }), controller.updateStatus);

  router.get('/:id/photo', id, controller.getPhoto);
  router.put('/:id/photo', manage, id, singleFileUpload(), controller.uploadPhoto);

  router.get('/:id/skills', id, controller.listSkills);
  router.post('/:id/skills', manage, validate({ params: uuidParamSchema, body: addTeacherSkillSchema }), controller.addSkill);
  router.delete('/:id/skills/:skillId', manage, validate({ params: teacherSkillParamsSchema }), controller.removeSkill);

  router.get('/:id/assignments', validate({ params: uuidParamSchema, query: listTeacherAssignmentsQuerySchema }), controller.listAssignments);

  return router;
}
