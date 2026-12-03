import { EnrollmentStatus } from '@prisma/client';
import { z } from 'zod';
import { isoDateSchema } from '../../common/validation.js';
import { parseIsoDate, toIsoDate } from '../students/student.rules.js';

const enrolledAtSchema = isoDateSchema
  .refine((v) => v <= toIsoDate(new Date()), 'Enrollment date cannot be in the future')
  .transform(parseIsoDate);

export const createEnrollmentSchema = z.object({
  skillId: z.uuid('Select a skill'),
  enrolledAt: enrolledAtSchema.optional(),
});

export const updateEnrollmentSchema = z.object({ enrolledAt: enrolledAtSchema });

export const enrollmentStatusSchema = z.object({
  status: z.enum(EnrollmentStatus),
  reason: z.string().trim().min(3, 'A reason is required').max(500),
});

export const assignTeacherSchema = z.object({
  teacherProfileId: z.uuid('Select a teacher'),
  reason: z.string().trim().max(500).optional(),
  /** When accepting a Main Teacher recommendation. */
  recommendationId: z.uuid().optional(),
});

export const endAssignmentSchema = z.object({ reason: z.string().trim().max(500).optional() });

export const recommendTeacherSchema = z.object({
  teacherProfileId: z.uuid('Select a teacher'),
  reason: z.string().trim().max(500).optional(),
});

export const dismissRecommendationSchema = z.object({ note: z.string().trim().max(500).optional() });

export const enrollmentAssignmentParamsSchema = z.object({ id: z.uuid('Invalid id'), assignmentId: z.uuid('Invalid id') });
export const enrollmentRecommendationParamsSchema = z.object({ id: z.uuid('Invalid id'), recommendationId: z.uuid('Invalid id') });

export type CreateEnrollmentInput = z.infer<typeof createEnrollmentSchema>;
export type EnrollmentStatusInput = z.infer<typeof enrollmentStatusSchema>;
export type AssignTeacherInput = z.infer<typeof assignTeacherSchema>;
export type RecommendTeacherInput = z.infer<typeof recommendTeacherSchema>;
