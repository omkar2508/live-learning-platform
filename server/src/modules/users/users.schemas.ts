import { Role, UserStatus } from '@prisma/client';
import { z } from 'zod';
import { fullNameSchema, optionalEmailSchema, phoneSchema } from '../../common/validation.js';
import { isMinor } from '../students/student.rules.js';
import { studentProfileCreateSchema, studentProfileUpdateSchema } from '../students/student.schemas.js';

const rolesSchema = z
  .array(z.enum(Role))
  .min(1, 'At least one role is required')
  .refine((roles) => new Set(roles).size === roles.length, 'Roles must be unique')
  .refine(
    (roles) => !(roles.includes(Role.MAIN_TEACHER) && roles.includes(Role.SUB_TEACHER)),
    'A teacher is either MAIN_TEACHER or SUB_TEACHER, not both',
  );

const teacherProfileSchema = z.object({
  qualification: z.string().trim().max(255).nullable().optional(),
});

const isTeacherRole = (r: Role) => r === Role.MAIN_TEACHER || r === Role.SUB_TEACHER;

export const createUserSchema = z
  .object({
    fullName: fullNameSchema,
    phone: phoneSchema,
    email: optionalEmailSchema,
    /** Admin attests the email belongs to the user, enabling email password reset. */
    emailVerified: z.boolean().default(false),
    roles: rolesSchema,
    teacherProfile: teacherProfileSchema.optional(),
    studentProfile: studentProfileCreateSchema.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.roles.includes(Role.STUDENT) && !v.studentProfile) {
      ctx.addIssue({ code: 'custom', path: ['studentProfile'], message: 'Student details are required for the STUDENT role' });
    }
    if (v.studentProfile && !v.roles.includes(Role.STUDENT)) {
      ctx.addIssue({ code: 'custom', path: ['studentProfile'], message: 'studentProfile requires the STUDENT role' });
    }
    if (v.teacherProfile && !v.roles.some(isTeacherRole)) {
      ctx.addIssue({ code: 'custom', path: ['teacherProfile'], message: 'teacherProfile requires a teacher role' });
    }
    if (v.studentProfile?.dateOfBirth instanceof Date && isMinor(v.studentProfile.dateOfBirth) && v.studentProfile.guardians.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['studentProfile', 'guardians'],
        message: 'At least one guardian is required for a student under 18',
      });
    }
    if (v.emailVerified && !v.email) {
      ctx.addIssue({ code: 'custom', path: ['emailVerified'], message: 'Cannot verify an empty email' });
    }
  });

export const updateUserSchema = z
  .object({
    fullName: fullNameSchema.optional(),
    phone: phoneSchema.optional(),
    email: optionalEmailSchema,
    emailVerified: z.boolean().optional(),
    roles: rolesSchema.optional(),
    teacherProfile: teacherProfileSchema.optional(),
    /** Required fields (dateOfBirth, emergencyContacts) must be present when adding the STUDENT role. */
    studentProfile: studentProfileUpdateSchema.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Provide at least one field to update');

export const updateStatusSchema = z.object({
  status: z.enum(UserStatus),
  reason: z.string().trim().min(3, 'A reason is required').max(500),
});

export const listUsersQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  role: z.enum(Role).optional(),
  status: z.enum(UserStatus).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
export type UpdateStatusInput = z.infer<typeof updateStatusSchema>;
export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;
