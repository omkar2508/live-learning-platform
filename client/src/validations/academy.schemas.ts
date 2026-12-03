import { z } from 'zod';
import { GUARDIAN_RELATIONSHIPS } from '@/types/user';
import { phoneField } from './auth.schemas';
import { isMinorDob } from './user.schemas';

const optionalEmail = z.union([z.literal(''), z.email('Enter a valid email')]);
const name = z.string().trim().min(2, 'At least 2 characters').max(120);
const pin = z.union([z.literal(''), z.string().trim().regex(/^[1-9]\d{5}$/, 'PIN code must be 6 digits')]);
const pastDate = z
  .string()
  .min(1, 'Date of birth is required')
  .refine((v) => v <= new Date().toISOString().slice(0, 10), 'Must be a past date');

/** Shared identity + location fields for the student form (create and edit). */
const studentBase = {
  fullName: name,
  phone: phoneField,
  email: optionalEmail,
  emailVerified: z.boolean(),
  dateOfBirth: pastDate,
  area: z.string().trim().max(120),
  city: z.string().trim().max(80),
  state: z.string().trim().max(80),
  pinCode: pin,
};

export const studentEditSchema = z.object(studentBase).refine((v) => !v.emailVerified || !!v.email, {
  path: ['emailVerified'],
  message: 'Add an email first',
});
export type StudentEditForm = z.infer<typeof studentEditSchema>;

export const studentCreateSchema = z
  .object({
    ...studentBase,
    emergencyName: name,
    emergencyRelationship: z.string().trim().min(2, 'Relationship is required').max(60),
    emergencyPhone: phoneField,
    guardianName: z.string().trim(),
    guardianRelationship: z.enum(GUARDIAN_RELATIONSHIPS).optional(),
    guardianPhone: z.string().trim(),
    guardianEmail: optionalEmail,
    guardianConsent: z.boolean(),
    skillIds: z.array(z.string()),
  })
  .superRefine((v, ctx) => {
    if (v.emailVerified && !v.email) ctx.addIssue({ code: 'custom', path: ['emailVerified'], message: 'Add an email first' });
    const anyGuardianField = !!(v.guardianName || v.guardianPhone || v.guardianRelationship);
    if (isMinorDob(v.dateOfBirth) || anyGuardianField) {
      if (v.guardianName.length < 2) ctx.addIssue({ code: 'custom', path: ['guardianName'], message: 'Guardian name is required' });
      if (!v.guardianRelationship) ctx.addIssue({ code: 'custom', path: ['guardianRelationship'], message: 'Select a relationship' });
      if (!phoneField.safeParse(v.guardianPhone).success) {
        ctx.addIssue({ code: 'custom', path: ['guardianPhone'], message: 'Enter a valid phone number' });
      }
    }
  });
export type StudentCreateForm = z.infer<typeof studentCreateSchema>;

export const guardianSchema = z.object({
  name,
  relationship: z.enum(GUARDIAN_RELATIONSHIPS, 'Select a relationship'),
  phone: phoneField,
  email: optionalEmail,
  consentGiven: z.boolean(),
});
export type GuardianForm = z.infer<typeof guardianSchema>;

export const contactSchema = z.object({
  name,
  relationship: z.string().trim().min(2, 'Relationship is required').max(60),
  phone: phoneField,
});
export type ContactForm = z.infer<typeof contactSchema>;

export const teacherFormSchema = z
  .object({
    fullName: name,
    phone: phoneField,
    email: optionalEmail,
    emailVerified: z.boolean(),
    teacherType: z.enum(['MAIN_TEACHER', 'SUB_TEACHER']),
    qualification: z.string().trim().max(255),
    skillIds: z.array(z.string()),
  })
  .refine((v) => !v.emailVerified || !!v.email, { path: ['emailVerified'], message: 'Add an email first' });
export type TeacherForm = z.infer<typeof teacherFormSchema>;

export const skillFormSchema = z.object({
  name: z.string().trim().min(2, 'At least 2 characters').max(80),
  description: z.string().trim().max(500),
});
export type SkillForm = z.infer<typeof skillFormSchema>;
