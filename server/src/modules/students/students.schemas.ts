import { IdentityDocumentType, UserStatus } from '@prisma/client';
import { z } from 'zod';
import { paginationQueryShape } from '../../common/pagination.js';
import { fullNameSchema, optionalEmailSchema, phoneSchema } from '../../common/validation.js';
import { isMinor } from './student.rules.js';
import { emergencyContactInputSchema, guardianInputSchema, studentProfileCreateSchema } from './student.schemas.js';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v === '' ? null : v));

/** Location fields (restricted visibility: Admin, Main Teacher, the student). */
export const locationShape = {
  area: optionalText(120),
  city: optionalText(80),
  state: optionalText(80),
  pinCode: z
    .union([z.literal(''), z.null(), z.string().trim().regex(/^[1-9]\d{5}$/, 'PIN code must be 6 digits')])
    .optional()
    .transform((v) => (v === '' ? null : v)),
};

export const createStudentSchema = z
  .object({
    fullName: fullNameSchema,
    phone: phoneSchema,
    email: optionalEmailSchema,
    emailVerified: z.boolean().default(false),
    dateOfBirth: studentProfileCreateSchema.shape.dateOfBirth,
    ...locationShape,
    emergencyContacts: studentProfileCreateSchema.shape.emergencyContacts,
    guardians: z.array(guardianInputSchema.omit({ id: true })).max(4).default([]),
    skillIds: z
      .array(z.uuid())
      .max(10)
      .default([])
      .refine((ids) => new Set(ids).size === ids.length, 'Each skill can only be selected once'),
    /** Set after the API reported EXISTING_USER_CONFIRMATION_REQUIRED, to link the existing person. */
    existingUserId: z.uuid().optional(),
  })
  .superRefine((v, ctx) => {
    // Zod still runs object refinements after a field error, so dateOfBirth may be the raw string.
    if (v.dateOfBirth instanceof Date && isMinor(v.dateOfBirth) && v.guardians.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['guardians'], message: 'At least one guardian is required for a student under 18' });
    }
    if (v.emailVerified && !v.email) {
      ctx.addIssue({ code: 'custom', path: ['emailVerified'], message: 'Cannot verify an empty email' });
    }
  });

export const updateStudentSchema = z
  .object({
    fullName: fullNameSchema.optional(),
    phone: phoneSchema.optional(),
    email: optionalEmailSchema,
    emailVerified: z.boolean().optional(),
    dateOfBirth: studentProfileCreateSchema.shape.dateOfBirth.optional(),
    ...locationShape,
  })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Provide at least one field to update');

export const listStudentsQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(UserStatus).optional(),
  skillId: z.uuid().optional(),
  ...paginationQueryShape,
});

export const emergencyContactsPutSchema = z.object({
  emergencyContacts: studentProfileCreateSchema.shape.emergencyContacts,
});

export const guardianCreateSchema = guardianInputSchema.omit({ id: true });
export const guardianUpdateSchema = guardianInputSchema
  .omit({ id: true })
  .partial()
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Provide at least one field to update');
export const guardianDeactivateSchema = z.object({ reason: z.string().trim().min(3).max(500).optional() });
export const listGuardiansQuerySchema = z.object({
  includeInactive: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

export const uploadDocumentSchema = z.object({ documentType: z.enum(IdentityDocumentType) });
export const revokeDocumentSchema = z.object({ reason: z.string().trim().min(3, 'A reason is required').max(500) });

export const studentGuardianParamsSchema = z.object({ id: z.uuid('Invalid id'), guardianId: z.uuid('Invalid id') });
export const studentDocumentParamsSchema = z.object({ id: z.uuid('Invalid id'), documentId: z.uuid('Invalid id') });

export { emergencyContactInputSchema };
export type CreateStudentInput = z.infer<typeof createStudentSchema>;
export type UpdateStudentInput = z.infer<typeof updateStudentSchema>;
export type ListStudentsQuery = z.infer<typeof listStudentsQuerySchema>;
export type GuardianCreateInput = z.infer<typeof guardianCreateSchema>;
export type GuardianUpdateInput = z.infer<typeof guardianUpdateSchema>;
