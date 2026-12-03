import { studentAttendanceHandler, studentAttendanceValidation } from '../attendance/attendance.routes.js';
import { Router } from 'express';
import { Permission } from '../../common/rbac/permissions.js';
import { uuidParamSchema } from '../../common/validation.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { requirePermissions } from '../../middlewares/authorize.js';
import { singleFileUpload } from '../../middlewares/upload.js';
import { validate } from '../../middlewares/validate.js';
import * as enrollmentsController from '../enrollments/enrollments.controller.js';
import { createEnrollmentSchema } from '../enrollments/enrollments.schemas.js';
import { updateStatusSchema } from '../users/users.schemas.js';
import * as controller from './students.controller.js';
import {
  createStudentSchema,
  emergencyContactsPutSchema,
  guardianCreateSchema,
  guardianDeactivateSchema,
  guardianUpdateSchema,
  listGuardiansQuerySchema,
  listStudentsQuerySchema,
  revokeDocumentSchema,
  studentDocumentParamsSchema,
  studentGuardianParamsSchema,
  updateStudentSchema,
  uploadDocumentSchema,
} from './students.schemas.js';

/**
 * Read routes carry no extra route permission where a student may read their own record;
 * studentPolicy decides (Admin: full, Main Teacher: staff, Sub-Teacher: assigned only, Student: self).
 */
export function studentsRoutes() {
  const router = Router();
  router.use(authenticate());

  const manage = requirePermissions(Permission.STUDENTS_MANAGE);
  const id = validate({ params: uuidParamSchema });

  router.get('/', requirePermissions(Permission.STUDENTS_READ), validate({ query: listStudentsQuerySchema }), controller.list);
  router.post('/', manage, validate({ body: createStudentSchema }), controller.create);
  router.get('/:id', id, controller.getById);
  router.patch('/:id', manage, validate({ params: uuidParamSchema, body: updateStudentSchema }), controller.update);
  router.patch('/:id/status', manage, validate({ params: uuidParamSchema, body: updateStatusSchema }), controller.updateStatus);

  router.get('/:id/photo', id, controller.getPhoto);
  router.put('/:id/photo', manage, id, singleFileUpload(), controller.uploadPhoto);

  router.get('/:id/emergency-contact', id, controller.getEmergencyContacts);
  router.put('/:id/emergency-contact', manage, validate({ params: uuidParamSchema, body: emergencyContactsPutSchema }), controller.putEmergencyContacts);

  router.get('/:id/guardians', validate({ params: uuidParamSchema, query: listGuardiansQuerySchema }), controller.listGuardians);
  router.post('/:id/guardians', manage, validate({ params: uuidParamSchema, body: guardianCreateSchema }), controller.addGuardian);
  router.patch(
    '/:id/guardians/:guardianId',
    manage,
    validate({ params: studentGuardianParamsSchema, body: guardianUpdateSchema }),
    controller.updateGuardian,
  );
  router.delete(
    '/:id/guardians/:guardianId',
    manage,
    validate({ params: studentGuardianParamsSchema, body: guardianDeactivateSchema }),
    controller.deactivateGuardian,
  );

  router.get('/:id/documents', requirePermissions(Permission.STUDENT_DOCUMENTS_READ), id, controller.listDocuments);
  router.post(
    '/:id/documents',
    requirePermissions(Permission.STUDENT_DOCUMENTS_MANAGE),
    id,
    singleFileUpload(),
    validate({ body: uploadDocumentSchema }),
    controller.uploadDocument,
  );
  router.get(
    '/:id/documents/:documentId/file',
    requirePermissions(Permission.STUDENT_DOCUMENTS_READ),
    validate({ params: studentDocumentParamsSchema }),
    controller.downloadDocument,
  );
  router.post(
    '/:id/documents/:documentId/revoke',
    requirePermissions(Permission.STUDENT_DOCUMENTS_MANAGE),
    validate({ params: studentDocumentParamsSchema, body: revokeDocumentSchema }),
    controller.revokeDocument,
  );

  router.get('/:id/enrollments', id, enrollmentsController.listForStudent);
  router.get('/:id/attendance', requirePermissions(Permission.ATTENDANCE_READ), studentAttendanceValidation, studentAttendanceHandler);
  router.post(
    '/:id/enrollments',
    requirePermissions(Permission.ENROLLMENTS_MANAGE),
    validate({ params: uuidParamSchema, body: createEnrollmentSchema }),
    enrollmentsController.createForStudent,
  );

  return router;
}
