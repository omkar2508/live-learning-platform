import { z } from 'zod';

/** Loose client check; the server performs authoritative E.164 normalization. */
export const phoneField = z
  .string()
  .trim()
  .min(1, 'Phone number is required')
  .refine((v) => /^\+?[\d\s()-]{10,20}$/.test(v) && v.replace(/\D/g, '').length >= 10, 'Enter a valid phone number');

/** Mirrors the server password policy so users get instant feedback. */
export const newPasswordField = z
  .string()
  .min(10, 'At least 10 characters')
  .max(128, 'At most 128 characters')
  .regex(/[a-z]/, 'Include a lowercase letter')
  .regex(/[A-Z]/, 'Include an uppercase letter')
  .regex(/\d/, 'Include a number');

export const loginSchema = z.object({
  phone: phoneField,
  password: z.string().min(1, 'Password is required'),
  rememberMe: z.boolean(),
});

export const forgotPasswordSchema = z.object({ phone: phoneField });

export const resetPasswordSchema = z
  .object({ newPassword: newPasswordField, confirmPassword: z.string() })
  .refine((v) => v.newPassword === v.confirmPassword, { path: ['confirmPassword'], message: 'Passwords do not match' });

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: newPasswordField,
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, { path: ['confirmPassword'], message: 'Passwords do not match' })
  .refine((v) => v.newPassword !== v.currentPassword, {
    path: ['newPassword'],
    message: 'New password must differ from the current one',
  });

export type LoginForm = z.infer<typeof loginSchema>;
export type ForgotPasswordForm = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordForm = z.infer<typeof resetPasswordSchema>;
export type ChangePasswordForm = z.infer<typeof changePasswordSchema>;
