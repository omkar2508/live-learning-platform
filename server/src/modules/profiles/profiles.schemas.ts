import { z } from 'zod';
import { fullNameSchema, optionalEmailSchema } from '../../common/validation.js';
import { locationShape } from '../students/students.schemas.js';

/**
 * Self-service fields only. Phone (login id), date of birth, guardians, enrollments,
 * account status and roles are administered by an Admin.
 */
export const updateMyProfileSchema = z
  .object({
    fullName: fullNameSchema.optional(),
    email: optionalEmailSchema,
    qualification: z.string().trim().max(255).nullable().optional(),
    // Students only
    ...locationShape,
  })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Provide at least one field to update');

export type UpdateMyProfileInput = z.infer<typeof updateMyProfileSchema>;
