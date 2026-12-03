import { BatchStatus } from '@prisma/client';
import { z } from 'zod';
import { paginationQueryShape } from '../../common/pagination.js';
import { classDurationSchema, isoDateSchema, localTimeSchema, optionalReasonSchema, reasonSchema, timeZoneSchema } from '../../common/validation.js';

export const scheduleInputSchema = z.object({
  dayOfWeek: z.number().int().min(1, 'Monday = 1').max(7, 'Sunday = 7'),
  startTime: localTimeSchema,
  durationMinutes: classDurationSchema,
  timezone: timeZoneSchema.optional(),
});

export const createBatchSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    skillId: z.uuid('Select a skill'),
    primaryTeacherProfileId: z.uuid('Select the primary teacher'),
    startDate: isoDateSchema,
    endDate: isoDateSchema,
    description: z.string().trim().max(1000).optional(),
    /** The first recurring schedule is created together with the batch. */
    schedules: z.array(scheduleInputSchema).min(1, 'Add at least one weekly schedule').max(7),
  })
  .refine((v) => v.endDate >= v.startDate, { path: ['endDate'], message: 'End date cannot be before the start date' });

export const updateBatchSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(1000).nullable().optional(),
    startDate: isoDateSchema.optional(),
    endDate: isoDateSchema.optional(),
    primaryTeacherProfileId: z.uuid().optional(),
    reason: optionalReasonSchema,
  })
  .strict()
  .refine((v) => Object.entries(v).some(([k, x]) => k !== 'reason' && x !== undefined), 'Provide at least one field to update');

export const batchStatusSchema = z.object({ status: z.enum(BatchStatus), reason: reasonSchema });

export const listBatchesQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  skillId: z.uuid().optional(),
  teacherProfileId: z.uuid().optional(),
  status: z.enum(BatchStatus).optional(),
  startFrom: isoDateSchema.optional(),
  startTo: isoDateSchema.optional(),
  endFrom: isoDateSchema.optional(),
  endTo: isoDateSchema.optional(),
  sort: z.enum(['name', 'startDate', 'endDate', 'createdAt']).default('startDate'),
  order: z.enum(['asc', 'desc']).default('desc'),
  ...paginationQueryShape,
});

export const addMemberSchema = z.object({ enrollmentId: z.uuid('Select an enrollment'), reason: optionalReasonSchema });
export const moveMemberSchema = z.object({ batchId: z.uuid('Select the target batch'), reason: reasonSchema });
export const closeMemberSchema = z.object({ reason: reasonSchema });
export const listMembersQuerySchema = z.object({ status: z.enum(['active', 'ended', 'all']).default('active') });

export const addSubstituteSchema = z.object({ teacherProfileId: z.uuid('Select a teacher') });
export const substituteParamsSchema = z.object({ id: z.uuid(), substituteId: z.uuid() });

export type CreateBatchInput = z.infer<typeof createBatchSchema>;
export type UpdateBatchInput = z.infer<typeof updateBatchSchema>;
export type ListBatchesQuery = z.infer<typeof listBatchesQuerySchema>;
export type ScheduleInput = z.infer<typeof scheduleInputSchema>;
