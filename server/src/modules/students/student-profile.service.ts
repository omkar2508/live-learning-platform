import type { Prisma } from '@prisma/client';
import { AppError, ErrorCode } from '../../common/errors.js';
import type { TransactionClient } from '../../database/prisma.js';
import { isMinor } from './student.rules.js';
import type { EmergencyContactInput, GuardianInput } from './student.schemas.js';

/** A student under 18 must always have at least one active guardian. */
export function assertGuardianRequirement(dateOfBirth: Date, activeGuardianCount: number) {
  if (isMinor(dateOfBirth) && activeGuardianCount < 1) {
    throw new AppError(400, ErrorCode.GUARDIAN_REQUIRED, 'A student under 18 must have at least one guardian', [
      { path: 'guardians', message: 'At least one guardian is required for a minor' },
    ]);
  }
}

/** Re-checks the minor/guardian invariant from the database inside a transaction. */
export async function assertGuardianRequirementFor(tx: TransactionClient, studentProfileId: string) {
  const profile = await tx.studentProfile.findUniqueOrThrow({
    where: { id: studentProfileId },
    select: { dateOfBirth: true, _count: { select: { guardians: { where: { deactivatedAt: null } } } } },
  });
  assertGuardianRequirement(profile.dateOfBirth, profile._count.guardians);
}

/** Builds the stored consent record; who recorded it is taken from the session, never the client. */
function buildConsentMetadata(guardian: GuardianInput, recordedByUserId: string): Prisma.InputJsonValue | undefined {
  if (!guardian.consent) return undefined;
  const now = new Date().toISOString();
  return {
    consentGiven: guardian.consent.consentGiven,
    method: guardian.consent.method,
    consentedAt: guardian.consent.consentedAt ?? (guardian.consent.consentGiven ? now : null),
    notes: guardian.consent.notes ?? null,
    recordedByUserId,
    recordedAt: now,
  };
}

export function guardianCreateData(guardian: GuardianInput, actorUserId: string) {
  const consentMetadata = buildConsentMetadata(guardian, actorUserId);
  return {
    name: guardian.name,
    relationship: guardian.relationship,
    phone: guardian.phone,
    email: guardian.email ?? null,
    ...(consentMetadata !== undefined ? { consentMetadata } : {}),
  };
}

export function emergencyContactCreateData(contact: EmergencyContactInput) {
  return { name: contact.name, relationship: contact.relationship, phone: contact.phone };
}

/**
 * Makes the stored guardians match `guardians`: items with an id are updated, items
 * without one are created and omitted ones are removed. Ids must belong to this student.
 */
export async function syncGuardians(
  tx: TransactionClient,
  studentProfileId: string,
  guardians: GuardianInput[],
  actorUserId: string,
) {
  const existing = await tx.guardian.findMany({
    where: { studentProfileId, deactivatedAt: null },
    select: { id: true },
  });
  const existingIds = new Set(existing.map((g) => g.id));
  const keepIds = new Set(guardians.flatMap((g) => (g.id ? [g.id] : [])));

  for (const id of keepIds) {
    if (!existingIds.has(id)) throw AppError.badRequest(`Guardian ${id} does not belong to this student`);
  }

  // Omitted guardians are deactivated (not deleted) so consent history survives.
  await tx.guardian.updateMany({
    where: { studentProfileId, deactivatedAt: null, id: { notIn: [...keepIds] } },
    data: { deactivatedAt: new Date(), deactivatedByUserId: actorUserId, deactivationReason: 'Removed by administrator' },
  });
  for (const guardian of guardians) {
    const data = guardianCreateData(guardian, actorUserId);
    if (guardian.id) {
      await tx.guardian.update({ where: { id: guardian.id }, data });
    } else {
      await tx.guardian.create({ data: { ...data, studentProfileId } });
    }
  }
}

export async function syncEmergencyContacts(
  tx: TransactionClient,
  studentProfileId: string,
  contacts: EmergencyContactInput[],
) {
  const existing = await tx.emergencyContact.findMany({ where: { studentProfileId }, select: { id: true } });
  const existingIds = new Set(existing.map((c) => c.id));
  const keepIds = new Set(contacts.flatMap((c) => (c.id ? [c.id] : [])));

  for (const id of keepIds) {
    if (!existingIds.has(id)) throw AppError.badRequest(`Emergency contact ${id} does not belong to this student`);
  }

  await tx.emergencyContact.deleteMany({ where: { studentProfileId, id: { notIn: [...keepIds] } } });
  for (const contact of contacts) {
    const data = emergencyContactCreateData(contact);
    if (contact.id) {
      await tx.emergencyContact.update({ where: { id: contact.id }, data });
    } else {
      await tx.emergencyContact.create({ data: { ...data, studentProfileId } });
    }
  }
}
