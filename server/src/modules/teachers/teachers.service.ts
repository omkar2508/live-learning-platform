import { SkillStatus, StoredFilePurpose, type Prisma } from '@prisma/client';
import type { Response } from 'express';
import { AuditAction, recordAudit } from '../../common/audit/audit.service.js';
import { AppError, ErrorCode } from '../../common/errors.js';
import { pageArgs, pageMeta, personSearchFilter } from '../../common/pagination.js';
import { teacherPolicy } from '../../common/rbac/policies.js';
import { deriveRoles, hasAnyRole, Role } from '../../common/rbac/roles.js';
import type { RequestMeta } from '../../common/request-meta.js';
import { sendStoredFile, storeUpload, withFileTransaction, type UploadedFile } from '../../common/storage/file.service.js';
import type { AuthContext } from '../../common/types.js';
import { prisma, type TransactionClient } from '../../database/prisma.js';
import { userNames } from '../enrollments/enrollments.service.js';
import { materializeIdentity, prepareIdentity, updateIdentityFields } from '../users/identity.service.js';
import type { UpdateStatusInput } from '../users/users.schemas.js';
import * as usersService from '../users/users.service.js';
import type { CreateTeacherInput, ListTeachersQuery, UpdateTeacherInput } from './teachers.schemas.js';

export function teacherCode(id: string) {
  return `TCH-${id.slice(0, 8).toUpperCase()}`;
}

const teacherInclude = {
  user: {
    include: { adminProfile: { select: { id: true } }, teacherProfile: { select: { isMainTeacher: true } }, studentProfile: { select: { id: true } } },
  },
  teacherSkills: { include: { skill: true }, orderBy: { createdAt: 'asc' } },
  _count: { select: { assignments: { where: { endAt: null } } } },
} satisfies Prisma.TeacherProfileInclude;

type TeacherRow = Prisma.TeacherProfileGetPayload<{ include: typeof teacherInclude }>;

function toTeacherSkillDto(ts: TeacherRow['teacherSkills'][number]) {
  return {
    id: ts.id,
    skill: { id: ts.skill.id, name: ts.skill.name, status: ts.skill.status },
    active: ts.removedAt === null,
    addedAt: ts.createdAt,
    removedAt: ts.removedAt,
  };
}

function toTeacherListItem(t: TeacherRow) {
  return {
    id: t.id,
    code: teacherCode(t.id),
    fullName: t.user.fullName,
    phone: t.user.phone,
    email: t.user.email,
    qualification: t.qualification,
    teacherType: t.isMainTeacher ? ('MAIN_TEACHER' as const) : ('SUB_TEACHER' as const),
    skills: t.teacherSkills.filter((s) => s.removedAt === null).map((s) => ({ id: s.skill.id, name: s.skill.name })),
    status: t.user.status,
    currentAssignments: t._count.assignments,
    hasProfilePhoto: t.user.profilePhotoFileId !== null,
    createdAt: t.createdAt,
  };
}

/** Admin sees qualification history and account data; others (Main Teacher, self) see current skills only. */
function toTeacherDetail(t: TeacherRow, isAdmin: boolean) {
  const base = {
    ...toTeacherListItem(t),
    emailVerified: t.user.emailVerifiedAt !== null,
    teacherSkills: t.teacherSkills.filter((s) => isAdmin || s.removedAt === null).map(toTeacherSkillDto),
  };
  if (!isAdmin) return base;
  return {
    ...base,
    account: {
      userId: t.user.id,
      roles: deriveRoles(t.user),
      mustChangePassword: t.user.mustChangePassword,
      lastLoginAt: t.user.lastLoginAt,
      updatedAt: t.updatedAt,
    },
  };
}

async function loadTeacher(db: TransactionClient | typeof prisma, id: string) {
  return db.teacherProfile.findUniqueOrThrow({ where: { id }, include: teacherInclude });
}

async function findTeacherOr404(db: TransactionClient | typeof prisma, id: string) {
  const teacher = await db.teacherProfile.findUnique({ where: { id }, select: { id: true, userId: true } });
  if (!teacher) throw AppError.notFound('Teacher not found');
  return teacher;
}

/** Adds (or re-activates) a qualification. Only active skills may be assigned. */
async function addSkillRecord(tx: TransactionClient, teacherProfileId: string, skillId: string) {
  const skill = await tx.skill.findUnique({ where: { id: skillId } });
  if (!skill) throw AppError.badRequest(`Skill ${skillId} does not exist`);
  if (skill.status !== SkillStatus.ACTIVE) throw new AppError(409, ErrorCode.SKILL_INACTIVE, `${skill.name} is inactive and cannot be assigned`);

  const existing = await tx.teacherSkill.findUnique({ where: { teacherProfileId_skillId: { teacherProfileId, skillId } } });
  if (existing && !existing.removedAt) {
    throw AppError.conflict(`The teacher is already qualified for ${skill.name}`, ErrorCode.DUPLICATE_TEACHER_SKILL);
  }
  if (existing) {
    // Re-qualification keeps the original row (and its id) rather than inserting a duplicate.
    return tx.teacherSkill.update({ where: { id: existing.id }, data: { removedAt: null, removedByUserId: null }, include: { skill: true } });
  }
  return tx.teacherSkill.create({ data: { teacherProfileId, skillId }, include: { skill: true } });
}

export async function listTeachers(query: ListTeachersQuery) {
  const where: Prisma.TeacherProfileWhereInput = {
    ...(query.teacherType ? { isMainTeacher: query.teacherType === 'MAIN_TEACHER' } : {}),
    ...(query.skillId ? { teacherSkills: { some: { skillId: query.skillId, removedAt: null } } } : {}),
    user: { ...(query.status ? { status: query.status } : {}), ...personSearchFilter(query.search) },
  };
  const [total, rows] = await prisma.$transaction([
    prisma.teacherProfile.count({ where }),
    prisma.teacherProfile.findMany({ where, include: teacherInclude, orderBy: { createdAt: 'desc' }, ...pageArgs(query) }),
  ]);
  return { data: rows.map(toTeacherListItem), meta: pageMeta(query, total) };
}

export async function getTeacher(actor: AuthContext, id: string) {
  await findTeacherOr404(prisma, id);
  if (!teacherPolicy.canView(actor, id)) throw AppError.forbidden();
  return toTeacherDetail(await loadTeacher(prisma, id), hasAnyRole(actor.roles, Role.ADMIN));
}

/** Creates (or links) the identity, TeacherProfile and TeacherSkill rows atomically. */
export async function createTeacher(actor: AuthContext, input: CreateTeacherInput, meta: RequestMeta) {
  const prepared = await prepareIdentity(input, 'teacherProfile');

  const created = await prisma.$transaction(async (tx) => {
    const userId = await materializeIdentity(tx, prepared, input);
    const teacher = await tx.teacherProfile.create({
      data: { userId, isMainTeacher: input.teacherType === 'MAIN_TEACHER', qualification: input.qualification ?? null },
    });
    for (const skillId of input.skillIds) await addSkillRecord(tx, teacher.id, skillId);
    await recordAudit(
      {
        actor,
        action: AuditAction.TEACHER_CREATED,
        entityType: 'TeacherProfile',
        entityId: teacher.id,
        metadata: { userId, teacherType: input.teacherType, skillIds: input.skillIds, linkedExistingUser: prepared.mode === 'existing' },
        meta,
      },
      tx,
    );
    return loadTeacher(tx, teacher.id);
  });

  return {
    teacher: toTeacherDetail(created, true),
    temporaryPassword: prepared.mode === 'new' ? prepared.temporaryPassword : null,
    linkedExistingUser: prepared.mode === 'existing',
  };
}

export async function updateTeacher(actor: AuthContext, id: string, input: UpdateTeacherInput, meta: RequestMeta) {
  const updated = await prisma.$transaction(async (tx) => {
    const teacher = await tx.teacherProfile.findUnique({ where: { id } });
    if (!teacher) throw AppError.notFound('Teacher not found');

    await updateIdentityFields(tx, teacher.userId, input);
    const isMainTeacher = input.teacherType !== undefined ? input.teacherType === 'MAIN_TEACHER' : undefined;
    await tx.teacherProfile.update({
      where: { id },
      data: {
        ...(isMainTeacher !== undefined ? { isMainTeacher } : {}),
        ...(input.qualification !== undefined ? { qualification: input.qualification } : {}),
      },
    });
    await recordAudit(
      {
        actor,
        action: AuditAction.TEACHER_UPDATED,
        entityType: 'TeacherProfile',
        entityId: id,
        metadata: {
          changedFields: Object.keys(input).filter((k) => input[k as keyof UpdateTeacherInput] !== undefined),
          ...(isMainTeacher !== undefined && isMainTeacher !== teacher.isMainTeacher
            ? { teacherType: { from: teacher.isMainTeacher ? 'MAIN_TEACHER' : 'SUB_TEACHER', to: input.teacherType } }
            : {}),
        },
        meta,
      },
      tx,
    );
    return loadTeacher(tx, id);
  });
  return toTeacherDetail(updated, true);
}

/**
 * Account status is identity-wide (reuses Module 1). Existing assignments stay on record;
 * an inactive teacher simply cannot receive new ones. The open count is returned so the
 * admin can reassign those students.
 */
export async function setTeacherStatus(actor: AuthContext, id: string, input: UpdateStatusInput, meta: RequestMeta) {
  const teacher = await findTeacherOr404(prisma, id);
  await usersService.updateStatus(actor, teacher.userId, input, meta);
  return toTeacherDetail(await loadTeacher(prisma, id), true);
}

export async function listTeacherSkills(actor: AuthContext, id: string) {
  await findTeacherOr404(prisma, id);
  if (!teacherPolicy.canView(actor, id)) throw AppError.forbidden();
  const isAdmin = hasAnyRole(actor.roles, Role.ADMIN);
  const rows = await prisma.teacherSkill.findMany({
    where: { teacherProfileId: id, ...(isAdmin ? {} : { removedAt: null }) },
    include: { skill: true },
    orderBy: { createdAt: 'asc' },
  });
  const names = await userNames(prisma, rows.map((r) => r.removedByUserId));
  return rows.map((r) => ({
    ...toTeacherSkillDto(r),
    removedBy: r.removedByUserId ? { userId: r.removedByUserId, fullName: names.get(r.removedByUserId) ?? 'Unknown' } : null,
  }));
}

export async function addTeacherSkill(actor: AuthContext, id: string, skillId: string, meta: RequestMeta) {
  await findTeacherOr404(prisma, id);
  return prisma.$transaction(async (tx) => {
    const ts = await addSkillRecord(tx, id, skillId);
    await recordAudit(
      { actor, action: AuditAction.TEACHER_SKILL_ADDED, entityType: 'TeacherSkill', entityId: ts.id, metadata: { teacherProfileId: id, skillId }, meta },
      tx,
    );
    return toTeacherSkillDto(ts);
  });
}

/**
 * Removes a qualification by marking it removed (history kept). Refused while the teacher
 * still has open assignments for that skill, or if it is their last active skill.
 */
export async function removeTeacherSkill(actor: AuthContext, id: string, skillId: string, meta: RequestMeta) {
  await findTeacherOr404(prisma, id);
  return prisma.$transaction(async (tx) => {
    const ts = await tx.teacherSkill.findUnique({ where: { teacherProfileId_skillId: { teacherProfileId: id, skillId } }, include: { skill: true } });
    if (!ts || ts.removedAt) throw AppError.notFound('The teacher is not qualified for this skill');

    const openForSkill = await tx.teacherAssignment.count({ where: { teacherProfileId: id, endAt: null, enrollment: { skillId } } });
    if (openForSkill > 0) {
      throw AppError.conflict(
        `The teacher still has ${openForSkill} open ${ts.skill.name} assignment(s). Reassign those students first.`,
        ErrorCode.TEACHER_HAS_OPEN_ASSIGNMENTS,
      );
    }
    const remaining = await tx.teacherSkill.count({ where: { teacherProfileId: id, removedAt: null, id: { not: ts.id } } });
    if (remaining === 0) throw AppError.badRequest('A teacher must keep at least one teaching skill');

    const updated = await tx.teacherSkill.update({
      where: { id: ts.id },
      data: { removedAt: new Date(), removedByUserId: actor.userId },
      include: { skill: true },
    });
    await recordAudit(
      { actor, action: AuditAction.TEACHER_SKILL_REMOVED, entityType: 'TeacherSkill', entityId: ts.id, metadata: { teacherProfileId: id, skillId }, meta },
      tx,
    );
    return toTeacherSkillDto(updated);
  });
}

export async function setTeacherPhoto(actor: AuthContext, id: string, file: UploadedFile | undefined, meta: RequestMeta) {
  const teacher = await findTeacherOr404(prisma, id);
  await withFileTransaction(async (tx, track) => {
    const stored = await storeUpload(tx, file, StoredFilePurpose.PROFILE_PHOTO, actor.userId, track);
    await tx.user.update({ where: { id: teacher.userId }, data: { profilePhotoFileId: stored.id } });
    await recordAudit(
      { actor, action: AuditAction.TEACHER_PHOTO_UPDATED, entityType: 'TeacherProfile', entityId: id, metadata: { fileId: stored.id }, meta },
      tx,
    );
  });
  return { hasProfilePhoto: true };
}

export async function sendTeacherPhoto(actor: AuthContext, id: string, res: Response) {
  const teacher = await findTeacherOr404(prisma, id);
  if (!teacherPolicy.canView(actor, id)) throw AppError.forbidden();
  const user = await prisma.user.findUniqueOrThrow({ where: { id: teacher.userId }, include: { profilePhoto: true } });
  if (!user.profilePhoto) throw AppError.notFound('No profile photo');
  await sendStoredFile(res, user.profilePhoto, 'inline');
}
