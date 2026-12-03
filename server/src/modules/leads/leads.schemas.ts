import { LeadInteractionType, LeadSourceStatus, LeadStatus } from '@prisma/client';
import { z } from 'zod';
import { paginationQueryShape } from '../../common/pagination.js';
import {
  fullNameSchema,
  instantSchema,
  isoDateSchema,
  optionalEmailSchema,
  optionalReasonSchema,
  phoneSchema,
} from '../../common/validation.js';
import { locationShape } from '../students/students.schemas.js';
import { emergencyContactInputSchema, guardianInputSchema, studentProfileCreateSchema } from '../students/student.schemas.js';

const notesSchema = z
  .string()
  .trim()
  .max(2000)
  .nullable()
  .optional()
  .transform((v) => (v === '' ? null : v));

export const createLeadSchema = z.object({
  fullName: fullNameSchema,
  phone: phoneSchema,
  email: optionalEmailSchema,
  interestedSkillId: z.uuid('Select a skill'),
  sourceId: z.uuid('Select a lead source'),
  notes: notesSchema,
  nextFollowUpAt: instantSchema.nullable().optional(),
});

export const updateLeadSchema = z
  .object({
    fullName: fullNameSchema.optional(),
    phone: phoneSchema.optional(),
    email: optionalEmailSchema,
    interestedSkillId: z.uuid().optional(),
    sourceId: z.uuid().optional(),
    notes: notesSchema,
    nextFollowUpAt: instantSchema.nullable().optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Provide at least one field to update');

export const leadStatusSchema = z
  .object({
    status: z.enum(LeadStatus),
    reason: optionalReasonSchema,
  })
  .refine((v) => v.status !== LeadStatus.CLOSED || (v.reason && v.reason.length >= 3), {
    path: ['reason'],
    message: 'A reason is required to close a lead',
  });

export const listLeadsQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(LeadStatus).optional(),
  skillId: z.uuid().optional(),
  sourceId: z.uuid().optional(),
  followUp: z.enum(['overdue', 'today', 'upcoming', 'none']).optional(),
  followUpFrom: isoDateSchema.optional(),
  followUpTo: isoDateSchema.optional(),
  createdFrom: isoDateSchema.optional(),
  createdTo: isoDateSchema.optional(),
  sort: z.enum(['createdAt', 'nextFollowUpAt']).default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
  ...paginationQueryShape,
});

export const createInteractionSchema = z.object({
  interactionType: z.enum(LeadInteractionType),
  /** Defaults to now; cannot be in the future. */
  interactionDate: instantSchema.optional(),
  notes: z.string().trim().min(2, 'Add a note about the interaction').max(2000),
  /** When omitted, the pending follow-up is considered done (cleared). */
  nextFollowUpAt: instantSchema.nullable().optional(),
});

export const createLeadSourceSchema = z.object({ name: z.string().trim().min(2).max(60), sortOrder: z.number().int().min(0).max(1000).optional() });
export const updateLeadSourceSchema = z
  .object({ name: z.string().trim().min(2).max(60).optional(), status: z.enum(LeadSourceStatus).optional(), sortOrder: z.number().int().min(0).max(1000).optional() })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Provide at least one field to update');

/**
 * Conversion. Student details are required only when a new StudentProfile is created;
 * teacher and batch are optional — when omitted they remain explicit pending steps.
 */
export const convertLeadSchema = z.object({
  existingUserId: z.uuid().optional(),
  email: optionalEmailSchema,
  emailVerified: z.boolean().default(false),
  studentProfile: z
    .object({
      dateOfBirth: studentProfileCreateSchema.shape.dateOfBirth,
      ...locationShape,
      emergencyContacts: z.array(emergencyContactInputSchema.omit({ id: true })).min(1, 'At least one emergency contact is required').max(3),
      guardians: z.array(guardianInputSchema.omit({ id: true })).max(4).default([]),
    })
    .optional(),
  teacherProfileId: z.uuid().optional(),
  assignmentReason: optionalReasonSchema,
  batchId: z.uuid().optional(),
  membershipReason: optionalReasonSchema,
});

export type CreateLeadInput = z.infer<typeof createLeadSchema>;
export type UpdateLeadInput = z.infer<typeof updateLeadSchema>;
export type LeadStatusInput = z.infer<typeof leadStatusSchema>;
export type ListLeadsQuery = z.infer<typeof listLeadsQuerySchema>;
export type CreateInteractionInput = z.infer<typeof createInteractionSchema>;
export type ConvertLeadInput = z.infer<typeof convertLeadSchema>;
