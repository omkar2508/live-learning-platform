import { ClassSessionStatus, ClassSessionType, MeetingProvider } from '@prisma/client';
import { z } from 'zod';
import { paginationQueryShape } from '../../common/pagination.js';
import {
  classDurationSchema,
  instantSchema,
  isoDateSchema,
  localTimeSchema,
  optionalReasonSchema,
  reasonSchema,
  timeZoneSchema,
} from '../../common/validation.js';
import { scheduleInputSchema } from '../batches/batches.schemas.js';

export const createScheduleSchema = scheduleInputSchema.extend({
  /** Defaults to today (or the batch start date, whichever is later). */
  effectiveFrom: isoDateSchema.optional(),
});

/** A schedule edit never rewrites the old row: it ends it and creates a new version. */
export const changeScheduleSchema = z
  .object({
    dayOfWeek: z.number().int().min(1).max(7).optional(),
    startTime: localTimeSchema.optional(),
    durationMinutes: classDurationSchema.optional(),
    timezone: timeZoneSchema.optional(),
    effectiveFrom: isoDateSchema.optional(),
    reason: optionalReasonSchema,
  })
  .refine(
    (v) => v.dayOfWeek !== undefined || v.startTime !== undefined || v.durationMinutes !== undefined || v.timezone !== undefined,
    'Change at least the day, time, duration or time zone',
  );

export const endScheduleSchema = z.object({
  /** Last date the schedule applies (defaults to today). */
  effectiveUntil: isoDateSchema.optional(),
  reason: reasonSchema,
});

export const listSessionsQuerySchema = z
  .object({
    from: instantSchema,
    to: instantSchema,
    batchId: z.uuid().optional(),
    skillId: z.uuid().optional(),
    teacherProfileId: z.uuid().optional(),
    status: z.enum(ClassSessionStatus).optional(),
    sessionType: z.enum(ClassSessionType).optional(),
    ...paginationQueryShape,
    pageSize: z.coerce.number().int().min(1).max(500).default(200),
  })
  .refine((v) => v.to > v.from, { path: ['to'], message: '"to" must be after "from"' })
  .refine((v) => v.to.getTime() - v.from.getTime() <= 100 * 86_400_000, { path: ['to'], message: 'Range may not exceed 100 days' });

const localStart = {
  date: isoDateSchema,
  startTime: localTimeSchema,
  timezone: timeZoneSchema.optional(),
};

export const substituteSchema = z.object({ teacherProfileId: z.uuid('Select a teacher'), reason: optionalReasonSchema });

export const rescheduleSchema = z.object({
  ...localStart,
  durationMinutes: classDurationSchema.optional(),
  teacherProfileId: z.uuid().optional(),
  reason: reasonSchema,
});

export const cancelSessionSchema = z.object({ reason: reasonSchema });

const meetingUrlSchema = z
  .url('Enter a valid URL')
  .max(500)
  .refine((u) => u.startsWith('https://'), 'Meeting links must use https');

export const meetingSchema = z
  .object({
    meetingProvider: z.enum(MeetingProvider).nullable(),
    meetingUrl: meetingUrlSchema.nullable(),
  })
  .refine((v) => (v.meetingProvider === null) === (v.meetingUrl === null), 'Provide both provider and link, or clear both');

export const makeUpSchema = z.object({
  ...localStart,
  durationMinutes: classDurationSchema,
  teacherProfileId: z.uuid('Select a teacher'),
  /** Explicit roster — never "everyone in the batch". */
  enrollmentIds: z
    .array(z.uuid())
    .min(1, 'Select at least one student')
    .max(100)
    .refine((ids) => new Set(ids).size === ids.length, 'Each student can only be selected once'),
  originalSessionId: z.uuid().optional(),
  meetingProvider: z.enum(MeetingProvider).optional(),
  meetingUrl: meetingUrlSchema.optional(),
  reason: optionalReasonSchema,
});

export type CreateScheduleInput = z.infer<typeof createScheduleSchema>;
export type ChangeScheduleInput = z.infer<typeof changeScheduleSchema>;
export type ListSessionsQuery = z.infer<typeof listSessionsQuerySchema>;
export type RescheduleInput = z.infer<typeof rescheduleSchema>;
export type MakeUpInput = z.infer<typeof makeUpSchema>;
export type MeetingInput = z.infer<typeof meetingSchema>;
