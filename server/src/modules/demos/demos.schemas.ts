import { DemoBookingStatus, DemoEvaluationStatus, DemoMode, DemoSlotStatus } from '@prisma/client';
import { z } from 'zod';
import { paginationQueryShape } from '../../common/pagination.js';
import { instantSchema, isoDateSchema, localTimeSchema, optionalReasonSchema, reasonSchema, timeZoneSchema } from '../../common/validation.js';

const durationSchema = z
  .number()
  .int()
  .min(15, 'At least 15 minutes')
  .max(240, 'At most 240 minutes')
  .refine((v) => v % 15 === 0, 'Use 15-minute steps');

const slotFields = {
  skillId: z.uuid('Select a skill'),
  mainTeacherProfileId: z.uuid('Select a Main Teacher'),
  /** Local date + time in `timezone` (defaults to the school time zone). */
  date: isoDateSchema,
  startTime: localTimeSchema,
  timezone: timeZoneSchema.optional(),
  durationMinutes: durationSchema,
  mode: z.enum(DemoMode),
  capacity: z.number().int().min(1, 'Capacity must be at least 1').max(50),
  notes: z.string().trim().max(1000).nullable().optional(),
};

export const createDemoSlotSchema = z
  .object(slotFields)
  .refine((v) => v.mode !== DemoMode.ONE_TO_ONE || v.capacity === 1, {
    path: ['capacity'],
    message: 'One-to-one demos have a capacity of 1',
  });

export const updateDemoSlotSchema = z
  .object({
    skillId: slotFields.skillId.optional(),
    mainTeacherProfileId: slotFields.mainTeacherProfileId.optional(),
    date: slotFields.date.optional(),
    startTime: slotFields.startTime.optional(),
    timezone: slotFields.timezone,
    durationMinutes: slotFields.durationMinutes.optional(),
    mode: slotFields.mode.optional(),
    capacity: slotFields.capacity.optional(),
    notes: slotFields.notes,
  })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Provide at least one field to update')
  .refine((v) => (v.date === undefined) === (v.startTime === undefined), {
    path: ['startTime'],
    message: 'Provide both date and start time to move a slot',
  });

export const demoSlotStatusSchema = z.object({
  status: z.enum([DemoSlotStatus.COMPLETED, DemoSlotStatus.CANCELLED]),
  reason: optionalReasonSchema,
});

export const listDemoSlotsQuerySchema = z.object({
  from: instantSchema.optional(),
  to: instantSchema.optional(),
  status: z.enum(DemoSlotStatus).optional(),
  skillId: z.uuid().optional(),
  teacherProfileId: z.uuid().optional(),
  /** Only slots that can still take a booking. */
  available: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  ...paginationQueryShape,
});

export const createBookingSchema = z.object({
  leadId: z.uuid('Select a lead'),
  demoSlotId: z.uuid('Select a demo slot'),
  notes: z.string().trim().max(1000).optional(),
});

export const updateBookingSchema = z
  .object({
    status: z.enum([DemoBookingStatus.ATTENDED, DemoBookingStatus.ABSENT, DemoBookingStatus.CANCELLED]).optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
    reason: optionalReasonSchema,
  })
  .refine((v) => v.status !== undefined || v.notes !== undefined, 'Provide a status or notes')
  .refine((v) => v.status !== DemoBookingStatus.CANCELLED || (v.reason && v.reason.length >= 3), {
    path: ['reason'],
    message: 'A reason is required to cancel a booking',
  });

export const listBookingsQuerySchema = z.object({
  leadId: z.uuid().optional(),
  demoSlotId: z.uuid().optional(),
  status: z.enum(DemoBookingStatus).optional(),
  ...paginationQueryShape,
});

export const createEvaluationSchema = z
  .object({
    evaluationStatus: z.enum(DemoEvaluationStatus),
    skillLevel: z.string().trim().min(2, 'Describe the initial skill level').max(120),
    learningReadiness: z.string().trim().max(500).optional(),
    performanceNotes: z.string().trim().min(5, 'Add performance notes').max(2000),
    recommendation: z.string().trim().min(3, 'Add a recommendation').max(1000),
    recommendedSubTeacherProfileId: z.uuid().optional(),
    recommendationReason: z.string().trim().max(500).optional(),
  })
  .refine((v) => !v.recommendedSubTeacherProfileId || (v.recommendationReason && v.recommendationReason.length >= 3), {
    path: ['recommendationReason'],
    message: 'Explain why you recommend this teacher',
  });

export { reasonSchema };
export type CreateDemoSlotInput = z.infer<typeof createDemoSlotSchema>;
export type UpdateDemoSlotInput = z.infer<typeof updateDemoSlotSchema>;
export type ListDemoSlotsQuery = z.infer<typeof listDemoSlotsQuerySchema>;
export type CreateBookingInput = z.infer<typeof createBookingSchema>;
export type UpdateBookingInput = z.infer<typeof updateBookingSchema>;
export type ListBookingsQuery = z.infer<typeof listBookingsQuerySchema>;
export type CreateEvaluationInput = z.infer<typeof createEvaluationSchema>;
