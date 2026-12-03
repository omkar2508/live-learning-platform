import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuditAction, recordAudit } from '../../common/audit/audit.service.js';
import type { RequestMeta } from '../../common/request-meta.js';
import type { AuthContext } from '../../common/types.js';
import { prisma, type TransactionClient } from '../../database/prisma.js';

/**
 * Configurable business rules. Values are read at the moment of an event and the
 * effective value is snapshotted onto the resulting record (packages, attendance),
 * so later changes never rewrite history.
 */
export const packagePolicySchema = z
  .object({
    defaultUnits: z.number().int().min(1).max(100),
    defaultValidityDays: z.number().int().min(1).max(365),
    allowCustomUnits: z.boolean(),
    allowCustomValidity: z.boolean(),
    /** Units consumed per supported session length. V1: 60 → 1, 120 → 2 (90 not supported). */
    unitsByDuration: z
      .record(z.enum(['60', '120']), z.number().int().min(1).max(10))
      .refine((m) => m['60'] !== undefined && m['120'] !== undefined, 'Define units for 60 and 120 minutes'),
  })
  .strict();

export const attendancePolicySchema = z
  .object({
    /** A student cancellation at least this many hours before the start is "on time". */
    cancellationNoticeHours: z.number().int().min(0).max(168),
    chargeOnTimeCancellation: z.boolean(),
    chargeLateCancellation: z.boolean(),
    chargeNoShow: z.boolean(),
  })
  .strict();

export const businessProfileSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    address: z.string().trim().max(300).nullable(),
    phone: z.string().trim().max(30).nullable(),
    email: z.string().trim().max(254).nullable(),
    taxId: z.string().trim().max(40).nullable(),
    receiptFooter: z.string().trim().max(300).nullable(),
  })
  .strict();

export type PackagePolicy = z.infer<typeof packagePolicySchema>;
export type AttendancePolicy = z.infer<typeof attendancePolicySchema>;
export type BusinessProfile = z.infer<typeof businessProfileSchema>;

const DEFINITIONS = {
  'package-policy': {
    schema: packagePolicySchema,
    defaults: { defaultUnits: 8, defaultValidityDays: 28, allowCustomUnits: true, allowCustomValidity: true, unitsByDuration: { '60': 1, '120': 2 } },
  },
  'attendance-policy': {
    schema: attendancePolicySchema,
    defaults: { cancellationNoticeHours: 24, chargeOnTimeCancellation: false, chargeLateCancellation: true, chargeNoShow: true },
  },
  'business-profile': {
    schema: businessProfileSchema,
    defaults: { name: 'Live Learning Platform', address: null, phone: null, email: null, taxId: null, receiptFooter: 'Thank you.' },
  },
} as const;

export type SettingKey = keyof typeof DEFINITIONS;
type SettingValue<K extends SettingKey> = z.infer<(typeof DEFINITIONS)[K]['schema']>;

export const SETTING_KEYS = Object.keys(DEFINITIONS) as SettingKey[];

/** Current effective value (stored value merged over code defaults, then validated). */
export async function getSetting<K extends SettingKey>(key: K, db: TransactionClient | typeof prisma = prisma): Promise<SettingValue<K>> {
  const row = await db.systemSetting.findUnique({ where: { key } });
  const merged = { ...DEFINITIONS[key].defaults, ...((row?.value as object | null) ?? {}) };
  return DEFINITIONS[key].schema.parse(merged) as SettingValue<K>;
}

export async function updateSetting<K extends SettingKey>(
  actor: AuthContext,
  key: K,
  patch: Partial<SettingValue<K>>,
  reason: string,
  meta: RequestMeta,
) {
  return prisma.$transaction(async (tx) => {
    const before = await getSetting(key, tx);
    const next = DEFINITIONS[key].schema.parse({ ...before, ...patch }) as SettingValue<K>;
    await tx.systemSetting.upsert({
      where: { key },
      create: { key, value: next as Prisma.InputJsonValue, updatedByUserId: actor.userId },
      update: { value: next as Prisma.InputJsonValue, updatedByUserId: actor.userId },
    });
    await recordAudit(
      { actor, action: AuditAction.SETTING_CHANGED, entityType: 'SystemSetting', reason, metadata: { key, before, after: next } as Prisma.InputJsonValue, meta },
      tx,
    );
    return next;
  });
}

export function settingSchema(key: SettingKey) {
  return DEFINITIONS[key].schema;
}
