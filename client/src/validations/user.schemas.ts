import { z } from 'zod';
import { GUARDIAN_RELATIONSHIPS } from '@/types/user';
import { phoneField } from './auth.schemas';

function ageOn(dob: string): number {
  const birth = new Date(`${dob}T00:00:00Z`);
  const now = new Date();
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  const m = now.getUTCMonth() - birth.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < birth.getUTCDate())) age--;
  return age;
}

export const isMinorDob = (dob: string) => !!dob && ageOn(dob) < 18;

const optionalEmail = z.union([z.literal(''), z.email('Enter a valid email')]);

export const profileSchema = z.object({
  fullName: z.string().trim().min(2, 'At least 2 characters').max(120),
  email: optionalEmail,
  qualification: z.string().trim().max(255).optional(),
  area: z.string().trim().max(120).optional(),
  city: z.string().trim().max(80).optional(),
  state: z.string().trim().max(80).optional(),
  pinCode: z.union([z.literal(''), z.string().trim().regex(/^[1-9]\d{5}$/, 'PIN code must be 6 digits')]).optional(),
});
export type ProfileForm = z.infer<typeof profileSchema>;

/** Admin "create user" form. Exactly one primary role is chosen in the UI. */
export const createUserFormSchema = z
  .object({
    fullName: z.string().trim().min(2, 'At least 2 characters').max(120),
    phone: phoneField,
    email: optionalEmail,
    emailVerified: z.boolean(),
    role: z.enum(['ADMIN', 'MAIN_TEACHER', 'SUB_TEACHER', 'STUDENT']),
    qualification: z.string().trim().max(255).optional(),
    dateOfBirth: z.string().optional(),
    guardianName: z.string().trim().optional(),
    guardianRelationship: z.enum(GUARDIAN_RELATIONSHIPS).optional(),
    guardianPhone: z.string().trim().optional(),
    guardianConsent: z.boolean(),
    emergencyName: z.string().trim().optional(),
    emergencyRelationship: z.string().trim().optional(),
    emergencyPhone: z.string().trim().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.emailVerified && !v.email) {
      ctx.addIssue({ code: 'custom', path: ['emailVerified'], message: 'Add an email first' });
    }
    if (v.role !== 'STUDENT') return;
    const req = (field: keyof typeof v, message: string) => {
      if (!v[field]) ctx.addIssue({ code: 'custom', path: [field], message });
    };
    req('dateOfBirth', 'Date of birth is required');
    if (v.dateOfBirth && new Date(v.dateOfBirth) > new Date()) {
      ctx.addIssue({ code: 'custom', path: ['dateOfBirth'], message: 'Must be a past date' });
    }
    req('emergencyName', 'Emergency contact name is required');
    req('emergencyRelationship', 'Relationship is required');
    req('emergencyPhone', 'Emergency contact phone is required');
    if (v.dateOfBirth && isMinorDob(v.dateOfBirth)) {
      req('guardianName', 'Guardian is required for students under 18');
      req('guardianRelationship', 'Select a relationship');
      req('guardianPhone', 'Guardian phone is required');
    }
  });
export type CreateUserForm = z.infer<typeof createUserFormSchema>;
