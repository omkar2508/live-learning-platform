import { EnrollmentStatus, SkillStatus, StoredFilePurpose, type Prisma } from '@prisma/client';
import type { Response } from 'express';
import { AuditAction, recordAudit } from '../../common/audit/audit.service.js';
import { AppError, ErrorCode } from '../../common/errors.js';
import { pageArgs, pageMeta, personSearchFilter } from '../../common/pagination.js';
import { studentPolicy, type StudentView } from '../../common/rbac/policies.js';
import type { RequestMeta } from '../../common/request-meta.js';
import { sendStoredFile, storeUpload, withFileTransaction, type UploadedFile } from '../../common/storage/file.service.js';
import type { AuthContext } from '../../common/types.js';
import { prisma, type TransactionClient } from '../../database/prisma.js';
import { materializeIdentity, prepareIdentity, updateIdentityFields } from '../users/identity.service.js';
import type { UpdateStatusInput } from '../users/users.schemas.js';
import * as usersService from '../users/users.service.js';
import {
  toDocumentDto,
  toEmergencyContactDto,
  toGuardianDto,
  toStudentDetail,
  toStudentListItem,
  studentDetailInclude,
  studentListInclude,
} from './student.mapper.js';
import {
  assertGuardianRequirementFor,
  emergencyContactCreateData,
  guardianCreateData,
  syncEmergencyContacts,
} from './student-profile.service.js';
import type { EmergencyContactInput } from './student.schemas.js';
import type {
  CreateStudentInput,
  GuardianCreateInput,
  GuardianUpdateInput,
  ListStudentsQuery,
  UpdateStudentInput,
} from './students.schemas.js';

// ---------------------------------------------------------------------------
// Access helpers
// ---------------------------------------------------------------------------

/** Loads the student (minimal) and resolves the actor's view; 404 if missing, 403 if no access. */
export async function resolveStudentAccess(actor: AuthContext, studentProfileId: string) {
  const student = await prisma.studentProfile.findUnique({
    where: { id: studentProfileId },
    select: { id: true, userId: true, dateOfBirth: true },
  });
  if (!student) throw AppError.notFound('Student not found');
  const view = await studentPolicy.view(actor, student);
  if (!view) throw AppError.forbidden();
  return { student, view };
}

function requireView(view: StudentView, allowed: StudentView[]) {
  if (!allowed.includes(view)) throw AppError.forbidden();
}

async function loadDetail(db: TransactionClient | typeof prisma, id: string) {
  return db.studentProfile.findUniqueOrThrow({ where: { id }, include: studentDetailInclude });
}

/** Creates an enrollment (+ its first history entry) for an ACTIVE skill. Shared with the enrollments module. */
export async function createEnrollmentRecord(
  tx: TransactionClient,
  args: { studentProfileId: string; skillId: string; actorUserId: string; enrolledAt?: Date; reason?: string },
) {
  const skill = await tx.skill.findUnique({ where: { id: args.skillId } });
  if (!skill) throw AppError.badRequest(`Skill ${args.skillId} does not exist`);
  if (skill.status !== SkillStatus.ACTIVE) {
    throw new AppError(409, ErrorCode.SKILL_INACTIVE, `${skill.name} is not open for new enrollments`);
  }
  const existing = await tx.enrollment.findUnique({
    where: { studentProfileId_skillId: { studentProfileId: args.studentProfileId, skillId: args.skillId } },
  });
  if (existing) {
    throw AppError.conflict(
      existing.status === EnrollmentStatus.ACTIVE
        ? `The student is already enrolled in ${skill.name}`
        : `The student has an inactive ${skill.name} enrollment. Reactivate it instead of creating a new one.`,
      ErrorCode.DUPLICATE_ENROLLMENT,
    );
  }
  const enrollment = await tx.enrollment.create({
    data: {
      studentProfileId: args.studentProfileId,
      skillId: args.skillId,
      status: EnrollmentStatus.ACTIVE,
      ...(args.enrolledAt ? { enrolledAt: args.enrolledAt } : {}),
      statusChanges: {
        create: { fromStatus: null, toStatus: EnrollmentStatus.ACTIVE, reason: args.reason ?? 'Enrolled', changedByUserId: args.actorUserId },
      },
    },
  });
  return { enrollment, skill };
}

// ---------------------------------------------------------------------------
// Students
// ---------------------------------------------------------------------------

export async function listStudents(actor: AuthContext, query: ListStudentsQuery) {
  const userFilter: Prisma.UserWhereInput = {
    ...(query.status ? { status: query.status } : {}),
    ...personSearchFilter(query.search),
  };
  const where: Prisma.StudentProfileWhereInput = {
    AND: [
      studentPolicy.listScope(actor),
      { user: userFilter },
      ...(query.skillId ? [{ enrollments: { some: { skillId: query.skillId, status: EnrollmentStatus.ACTIVE } } }] : []),
    ],
  };

  const [total, rows] = await prisma.$transaction([
    prisma.studentProfile.count({ where }),
    prisma.studentProfile.findMany({ where, include: studentListInclude, orderBy: { createdAt: 'desc' }, ...pageArgs(query) }),
  ]);
  const view = studentPolicy.listView(actor);
  return { data: rows.map((r) => toStudentListItem(r, view)), meta: pageMeta(query, total) };
}

export async function getStudent(actor: AuthContext, id: string) {
  const { view } = await resolveStudentAccess(actor, id);
  return toStudentDetail(await loadDetail(prisma, id), view, { teacherProfileId: actor.teacherProfileId });
}

/**
 * Creates (or links) the identity, StudentProfile, emergency contacts, guardians and
 * enrollments in one transaction: any failure — e.g. an inactive skill — rolls back everything.
 */
export async function createStudent(actor: AuthContext, input: CreateStudentInput, meta: RequestMeta) {
  const prepared = await prepareIdentity(input, 'studentProfile');

  const created = await prisma.$transaction(async (tx) => {
    const userId = await materializeIdentity(tx, prepared, input);
    const profile = await tx.studentProfile.create({
      data: {
        userId,
        dateOfBirth: input.dateOfBirth,
        area: input.area ?? null,
        city: input.city ?? null,
        state: input.state ?? null,
        pinCode: input.pinCode ?? null,
        guardians: { create: input.guardians.map((g) => guardianCreateData(g, actor.userId)) },
        emergencyContacts: { create: input.emergencyContacts.map(emergencyContactCreateData) },
      },
    });
    for (const skillId of input.skillIds) {
      await createEnrollmentRecord(tx, { studentProfileId: profile.id, skillId, actorUserId: actor.userId, reason: 'Enrolled at registration' });
    }
    await recordAudit(
      {
        actor,
        action: AuditAction.STUDENT_CREATED,
        entityType: 'StudentProfile',
        entityId: profile.id,
        metadata: { userId, linkedExistingUser: prepared.mode === 'existing', skillIds: input.skillIds },
        meta,
      },
      tx,
    );
    return loadDetail(tx, profile.id);
  });

  return {
    student: toStudentDetail(created, 'full'),
    // Returned exactly once; null when an existing person (with their own password) was linked.
    temporaryPassword: prepared.mode === 'new' ? prepared.temporaryPassword : null,
    linkedExistingUser: prepared.mode === 'existing',
  };
}

export async function updateStudent(actor: AuthContext, id: string, input: UpdateStudentInput, meta: RequestMeta) {
  const updated = await prisma.$transaction(async (tx) => {
    const student = await tx.studentProfile.findUnique({ where: { id } });
    if (!student) throw AppError.notFound('Student not found');

    await updateIdentityFields(tx, student.userId, input);
    await tx.studentProfile.update({
      where: { id },
      data: {
        ...(input.dateOfBirth !== undefined ? { dateOfBirth: input.dateOfBirth } : {}),
        ...(input.area !== undefined ? { area: input.area } : {}),
        ...(input.city !== undefined ? { city: input.city } : {}),
        ...(input.state !== undefined ? { state: input.state } : {}),
        ...(input.pinCode !== undefined ? { pinCode: input.pinCode } : {}),
      },
    });
    // A corrected date of birth may turn the student into a minor.
    await assertGuardianRequirementFor(tx, id);

    await recordAudit(
      {
        actor,
        action: AuditAction.STUDENT_UPDATED,
        entityType: 'StudentProfile',
        entityId: id,
        metadata: { changedFields: Object.keys(input).filter((k) => input[k as keyof UpdateStudentInput] !== undefined) },
        meta,
      },
      tx,
    );
    return loadDetail(tx, id);
  });
  return toStudentDetail(updated, 'full');
}

/** Account status is identity-wide; reuses Module 1 (self-protection, session revocation, audit). */
export async function setStudentStatus(actor: AuthContext, id: string, input: UpdateStatusInput, meta: RequestMeta) {
  const student = await prisma.studentProfile.findUnique({ where: { id }, select: { userId: true } });
  if (!student) throw AppError.notFound('Student not found');
  await usersService.updateStatus(actor, student.userId, input, meta);
  return toStudentDetail(await loadDetail(prisma, id), 'full');
}

// ---------------------------------------------------------------------------
// Emergency contacts
// ---------------------------------------------------------------------------

export async function getEmergencyContacts(actor: AuthContext, id: string) {
  await resolveStudentAccess(actor, id); // every view (incl. assigned Sub-Teacher) may see these
  const contacts = await prisma.emergencyContact.findMany({ where: { studentProfileId: id }, orderBy: { createdAt: 'asc' } });
  return contacts.map(toEmergencyContactDto);
}

export async function replaceEmergencyContacts(actor: AuthContext, id: string, contacts: EmergencyContactInput[], meta: RequestMeta) {
  const student = await prisma.studentProfile.findUnique({ where: { id }, select: { id: true } });
  if (!student) throw AppError.notFound('Student not found');
  return prisma.$transaction(async (tx) => {
    await syncEmergencyContacts(tx, id, contacts);
    await recordAudit(
      { actor, action: AuditAction.EMERGENCY_CONTACTS_UPDATED, entityType: 'StudentProfile', entityId: id, metadata: { count: contacts.length }, meta },
      tx,
    );
    const rows = await tx.emergencyContact.findMany({ where: { studentProfileId: id }, orderBy: { createdAt: 'asc' } });
    return rows.map(toEmergencyContactDto);
  });
}

// ---------------------------------------------------------------------------
// Guardians (deactivated, never deleted)
// ---------------------------------------------------------------------------

export async function listGuardians(actor: AuthContext, id: string, includeInactive: boolean) {
  const { view } = await resolveStudentAccess(actor, id);
  if (!studentPolicy.canSeeGuardians(view)) throw AppError.forbidden();
  const guardians = await prisma.guardian.findMany({
    where: { studentProfileId: id, ...(includeInactive && view === 'full' ? {} : { deactivatedAt: null }) },
    orderBy: { createdAt: 'asc' },
  });
  return guardians.map(toGuardianDto);
}

export async function addGuardian(actor: AuthContext, id: string, input: GuardianCreateInput, meta: RequestMeta) {
  const student = await prisma.studentProfile.findUnique({ where: { id }, select: { id: true } });
  if (!student) throw AppError.notFound('Student not found');
  return prisma.$transaction(async (tx) => {
    const guardian = await tx.guardian.create({ data: { ...guardianCreateData(input, actor.userId), studentProfileId: id } });
    await recordAudit(
      { actor, action: AuditAction.GUARDIAN_ADDED, entityType: 'Guardian', entityId: guardian.id, metadata: { studentProfileId: id }, meta },
      tx,
    );
    return toGuardianDto(guardian);
  });
}

async function findActiveGuardian(tx: TransactionClient, studentProfileId: string, guardianId: string) {
  const guardian = await tx.guardian.findFirst({ where: { id: guardianId, studentProfileId } });
  if (!guardian) throw AppError.notFound('Guardian not found');
  if (guardian.deactivatedAt) throw AppError.conflict('This guardian has been deactivated');
  return guardian;
}

export async function updateGuardian(actor: AuthContext, id: string, guardianId: string, input: GuardianUpdateInput, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    const guardian = await findActiveGuardian(tx, id, guardianId);
    const consentData = input.consent ? guardianCreateData({ ...guardian, ...input, consent: input.consent }, actor.userId) : null;
    const updated = await tx.guardian.update({
      where: { id: guardianId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.relationship !== undefined ? { relationship: input.relationship } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.email !== undefined ? { email: input.email } : {}),
        ...(consentData?.consentMetadata !== undefined ? { consentMetadata: consentData.consentMetadata } : {}),
      },
    });
    await recordAudit(
      {
        actor,
        action: AuditAction.GUARDIAN_UPDATED,
        entityType: 'Guardian',
        entityId: guardianId,
        metadata: { studentProfileId: id, changedFields: Object.keys(input) },
        meta,
      },
      tx,
    );
    return toGuardianDto(updated);
  });
}

/** "DELETE" deactivates: consent history is retained. A minor can never be left without a guardian. */
export async function deactivateGuardian(actor: AuthContext, id: string, guardianId: string, reason: string | undefined, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    await findActiveGuardian(tx, id, guardianId);
    const updated = await tx.guardian.update({
      where: { id: guardianId },
      data: { deactivatedAt: new Date(), deactivatedByUserId: actor.userId, deactivationReason: reason ?? null },
    });
    await assertGuardianRequirementFor(tx, id);
    await recordAudit(
      { actor, action: AuditAction.GUARDIAN_DEACTIVATED, entityType: 'Guardian', entityId: guardianId, reason: reason ?? null, metadata: { studentProfileId: id }, meta },
      tx,
    );
    return toGuardianDto(updated);
  });
}

// ---------------------------------------------------------------------------
// Identity documents (Admin manages; Admin + Main Teacher read; every download audited)
// ---------------------------------------------------------------------------

export async function listDocuments(actor: AuthContext, id: string) {
  const { view } = await resolveStudentAccess(actor, id);
  if (!studentPolicy.canSeeDocuments(view)) throw AppError.forbidden();
  const docs = await prisma.identityDocument.findMany({
    where: { studentProfileId: id, ...(view === 'full' ? {} : { revokedAt: null }) },
    include: { file: true },
    orderBy: { createdAt: 'desc' },
  });
  return docs.map(toDocumentDto);
}

export async function uploadDocument(
  actor: AuthContext,
  id: string,
  documentType: Prisma.IdentityDocumentCreateInput['documentType'],
  file: UploadedFile | undefined,
  meta: RequestMeta,
) {
  const student = await prisma.studentProfile.findUnique({ where: { id }, select: { id: true } });
  if (!student) throw AppError.notFound('Student not found');

  return withFileTransaction(async (tx, track) => {
    const stored = await storeUpload(tx, file, StoredFilePurpose.IDENTITY_DOCUMENT, actor.userId, track);
    const doc = await tx.identityDocument.create({
      data: { studentProfileId: id, fileId: stored.id, documentType, uploadedByUserId: actor.userId },
      include: { file: true },
    });
    await recordAudit(
      {
        actor,
        action: AuditAction.DOCUMENT_UPLOADED,
        entityType: 'IdentityDocument',
        entityId: doc.id,
        metadata: { studentProfileId: id, documentType, sizeBytes: stored.sizeBytes, mimeType: stored.mimeType },
        meta,
      },
      tx,
    );
    return toDocumentDto(doc);
  });
}

/** Streams the document. The access itself is written to the audit log first (sensitive access log). */
export async function downloadDocument(actor: AuthContext, id: string, documentId: string, res: Response, meta: RequestMeta) {
  const { view } = await resolveStudentAccess(actor, id);
  if (!studentPolicy.canSeeDocuments(view)) throw AppError.forbidden();
  const doc = await prisma.identityDocument.findFirst({ where: { id: documentId, studentProfileId: id }, include: { file: true } });
  if (!doc) throw AppError.notFound('Document not found');
  if (doc.revokedAt) throw AppError.conflict('This document has been revoked');

  await recordAudit({
    actor,
    action: AuditAction.DOCUMENT_ACCESSED,
    entityType: 'IdentityDocument',
    entityId: doc.id,
    metadata: { studentProfileId: id, documentType: doc.documentType, view },
    meta,
  });
  await sendStoredFile(res, doc.file, 'attachment');
}

export async function revokeDocument(actor: AuthContext, id: string, documentId: string, reason: string, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    const doc = await tx.identityDocument.findFirst({ where: { id: documentId, studentProfileId: id } });
    if (!doc) throw AppError.notFound('Document not found');
    if (doc.revokedAt) throw AppError.conflict('This document is already revoked');
    const updated = await tx.identityDocument.update({
      where: { id: documentId },
      data: { revokedAt: new Date(), revokedByUserId: actor.userId, revokeReason: reason },
      include: { file: true },
    });
    await recordAudit(
      { actor, action: AuditAction.DOCUMENT_REVOKED, entityType: 'IdentityDocument', entityId: documentId, reason, metadata: { studentProfileId: id }, meta },
      tx,
    );
    return toDocumentDto(updated);
  });
}

// ---------------------------------------------------------------------------
// Profile photo (private; served only to users who may view the student)
// ---------------------------------------------------------------------------

export async function setStudentPhoto(actor: AuthContext, id: string, file: UploadedFile | undefined, meta: RequestMeta) {
  const student = await prisma.studentProfile.findUnique({ where: { id }, select: { userId: true } });
  if (!student) throw AppError.notFound('Student not found');
  await withFileTransaction(async (tx, track) => {
    const stored = await storeUpload(tx, file, StoredFilePurpose.PROFILE_PHOTO, actor.userId, track);
    await tx.user.update({ where: { id: student.userId }, data: { profilePhotoFileId: stored.id } });
    await recordAudit(
      { actor, action: AuditAction.STUDENT_PHOTO_UPDATED, entityType: 'StudentProfile', entityId: id, metadata: { fileId: stored.id }, meta },
      tx,
    );
  });
  return { hasProfilePhoto: true };
}

export async function sendStudentPhoto(actor: AuthContext, id: string, res: Response) {
  const { student } = await resolveStudentAccess(actor, id);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: student.userId }, include: { profilePhoto: true } });
  if (!user.profilePhoto) throw AppError.notFound('No profile photo');
  await sendStoredFile(res, user.profilePhoto, 'inline');
}
