import { UserStatus } from '@prisma/client';
import { z } from 'zod';
import { paginationQueryShape } from '../../common/pagination.js';
import { fullNameSchema, optionalEmailSchema, phoneSchema } from '../../common/validation.js';

export const teacherTypeSchema = z.enum(['MAIN_TEACHER', 'SUB_TEACHER']);
export type TeacherType = z.infer<typeof teacherTypeSchema>;

const qualificationSchema = z
  .string()
  .trim()
  .max(255)
  .nullable()
  .optional()
  .transform((v) => (v === '' ? null : v));

export const createTeacherSchema = z
  .object({
    fullName: fullNameSchema,
    phone: phoneSchema,
    email: optionalEmailSchema,
    emailVerified: z.boolean().default(false),
    teacherType: teacherTypeSchema,
    qualification: qualificationSchema,
    skillIds: z
      .array(z.uuid())
      .min(1, 'Select at least one teaching skill')
      .max(20)
      .refine((ids) => new Set(ids).size === ids.length, 'Each skill can only be selected once'),
    existingUserId: z.uuid().optional(),
  })
  .refine((v) => !v.emailVerified || !!v.email, { path: ['emailVerified'], message: 'Cannot verify an empty email' });

export const updateTeacherSchema = z
  .object({
    fullName: fullNameSchema.optional(),
    phone: phoneSchema.optional(),
    email: optionalEmailSchema,
    emailVerified: z.boolean().optional(),
    teacherType: teacherTypeSchema.optional(),
    qualification: qualificationSchema,
  })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Provide at least one field to update');

export const listTeachersQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  skillId: z.uuid().optional(),
  teacherType: teacherTypeSchema.optional(),
  status: z.enum(UserStatus).optional(),
  ...paginationQueryShape,
});

export const addTeacherSkillSchema = z.object({ skillId: z.uuid('Select a skill') });
export const teacherSkillParamsSchema = z.object({ id: z.uuid('Invalid id'), skillId: z.uuid('Invalid id') });

export const listTeacherAssignmentsQuerySchema = z.object({
  status: z.enum(['current', 'ended', 'all']).default('current'),
  ...paginationQueryShape,
});

export type CreateTeacherInput = z.infer<typeof createTeacherSchema>;
export type UpdateTeacherInput = z.infer<typeof updateTeacherSchema>;
export type ListTeachersQuery = z.infer<typeof listTeachersQuerySchema>;
