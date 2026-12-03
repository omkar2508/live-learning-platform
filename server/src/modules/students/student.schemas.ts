import { GuardianRelationship } from '@prisma/client';
import { z } from 'zod';
import { fullNameSchema, isoDateSchema, optionalEmailSchema, phoneSchema } from '../../common/validation.js';
import { parseIsoDate, toIsoDate } from './student.rules.js';

export const consentInputSchema = z.object({
  consentGiven: z.boolean(),
  method: z.enum(['IN_PERSON', 'PHONE', 'WRITTEN', 'DIGITAL']),
  consentedAt: z.iso.datetime({ offset: true }).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const guardianInputSchema = z.object({
  id: z.uuid().optional(),
  name: fullNameSchema,
  relationship: z.enum(GuardianRelationship),
  phone: phoneSchema,
  email: optionalEmailSchema,
  consent: consentInputSchema.optional(),
});

export const emergencyContactInputSchema = z.object({
  id: z.uuid().optional(),
  name: fullNameSchema,
  relationship: z.string().trim().min(2).max(60),
  phone: phoneSchema,
});

const dateOfBirthSchema = isoDateSchema.refine(
  (v) => v >= '1900-01-01' && v <= toIsoDate(new Date()),
  'Date of birth must be a past date',
).transform(parseIsoDate);

const guardiansSchema = z.array(guardianInputSchema).max(4, 'At most 4 guardians');
const emergencyContactsSchema = z
  .array(emergencyContactInputSchema)
  .min(1, 'At least one emergency contact is required')
  .max(3, 'At most 3 emergency contacts');

export const studentProfileCreateSchema = z.object({
  dateOfBirth: dateOfBirthSchema,
  guardians: guardiansSchema.default([]),
  emergencyContacts: emergencyContactsSchema,
});

/** Partial update. Provided lists replace the existing set (matched by id). */
export const studentProfileUpdateSchema = z.object({
  dateOfBirth: dateOfBirthSchema.optional(),
  guardians: guardiansSchema.optional(),
  emergencyContacts: emergencyContactsSchema.optional(),
});

export type GuardianInput = z.infer<typeof guardianInputSchema>;
export type EmergencyContactInput = z.infer<typeof emergencyContactInputSchema>;
export type StudentProfileCreateInput = z.infer<typeof studentProfileCreateSchema>;
export type StudentProfileUpdateInput = z.infer<typeof studentProfileUpdateSchema>;
