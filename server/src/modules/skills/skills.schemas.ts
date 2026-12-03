import { SkillStatus } from '@prisma/client';
import { z } from 'zod';

const nameSchema = z.string().trim().min(2, 'Skill name must be at least 2 characters').max(80);
const descriptionSchema = z
  .string()
  .trim()
  .max(500)
  .nullable()
  .optional()
  .transform((v) => (v === '' ? null : v));

export const createSkillSchema = z.object({ name: nameSchema, description: descriptionSchema });

export const updateSkillSchema = z
  .object({ name: nameSchema.optional(), description: descriptionSchema })
  .refine((v) => v.name !== undefined || v.description !== undefined, 'Provide at least one field to update');

export const skillStatusSchema = z.object({
  status: z.enum(SkillStatus),
  reason: z.string().trim().max(500).optional(),
});

export const listSkillsQuerySchema = z.object({
  status: z.enum(SkillStatus).optional(),
  search: z.string().trim().max(80).optional(),
});

export type CreateSkillInput = z.infer<typeof createSkillSchema>;
export type UpdateSkillInput = z.infer<typeof updateSkillSchema>;
export type SkillStatusInput = z.infer<typeof skillStatusSchema>;
export type ListSkillsQuery = z.infer<typeof listSkillsQuerySchema>;
