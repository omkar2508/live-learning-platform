import { EnrollmentStatus, type Skill } from '@prisma/client';
import { AuditAction, recordAudit } from '../../common/audit/audit.service.js';
import { AppError, ErrorCode } from '../../common/errors.js';
import type { RequestMeta } from '../../common/request-meta.js';
import type { AuthContext } from '../../common/types.js';
import { prisma, type TransactionClient } from '../../database/prisma.js';
import type { CreateSkillInput, ListSkillsQuery, SkillStatusInput, UpdateSkillInput } from './skills.schemas.js';

/** "Indian  Classical Vocal" -> "indian-classical-vocal": the case-insensitive uniqueness key. */
export function skillSlug(name: string) {
  return name.trim().toLowerCase().replace(/\s+/g, '-');
}

export function toSkillDto(skill: Skill & { _count?: { enrollments?: number; teacherSkills?: number } }) {
  return {
    id: skill.id,
    name: skill.name,
    description: skill.description,
    status: skill.status,
    createdAt: skill.createdAt,
    updatedAt: skill.updatedAt,
    ...(skill._count
      ? { activeEnrollments: skill._count.enrollments ?? 0, qualifiedTeachers: skill._count.teacherSkills ?? 0 }
      : {}),
  };
}

export type SkillDto = ReturnType<typeof toSkillDto>;

async function assertSlugAvailable(db: TransactionClient | typeof prisma, slug: string, exceptId?: string) {
  const existing = await db.skill.findUnique({ where: { slug }, select: { id: true } });
  if (existing && existing.id !== exceptId) {
    throw AppError.conflict('A skill with this name already exists', ErrorCode.SKILL_ALREADY_EXISTS);
  }
}

export async function listSkills(query: ListSkillsQuery) {
  const skills = await prisma.skill.findMany({
    where: {
      ...(query.status ? { status: query.status } : {}),
      ...(query.search ? { name: { contains: query.search, mode: 'insensitive' } } : {}),
    },
    include: {
      _count: {
        select: {
          enrollments: { where: { status: EnrollmentStatus.ACTIVE } },
          teacherSkills: { where: { removedAt: null } },
        },
      },
    },
    orderBy: { name: 'asc' },
  });
  return skills.map(toSkillDto);
}

export async function createSkill(actor: AuthContext, input: CreateSkillInput, meta: RequestMeta) {
  const slug = skillSlug(input.name);
  return prisma.$transaction(async (tx) => {
    await assertSlugAvailable(tx, slug);
    const skill = await tx.skill.create({ data: { name: input.name, slug, description: input.description ?? null } });
    await recordAudit(
      { actor, action: AuditAction.SKILL_CREATED, entityType: 'Skill', entityId: skill.id, metadata: { name: skill.name }, meta },
      tx,
    );
    return toSkillDto(skill);
  });
}

export async function updateSkill(actor: AuthContext, id: string, input: UpdateSkillInput, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    const skill = await tx.skill.findUnique({ where: { id } });
    if (!skill) throw AppError.notFound('Skill not found');
    const slug = input.name !== undefined ? skillSlug(input.name) : undefined;
    if (slug) await assertSlugAvailable(tx, slug, id);

    const updated = await tx.skill.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name, slug } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
      },
    });
    await recordAudit(
      {
        actor,
        action: AuditAction.SKILL_UPDATED,
        entityType: 'Skill',
        entityId: id,
        metadata: { before: { name: skill.name, description: skill.description }, after: { name: updated.name, description: updated.description } },
        meta,
      },
      tx,
    );
    return toSkillDto(updated);
  });
}

/**
 * Deactivating a skill only stops *new* enrollments and teacher qualifications. Existing
 * enrollments, assignments and TeacherSkill history are left untouched.
 */
export async function setSkillStatus(actor: AuthContext, id: string, input: SkillStatusInput, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    const skill = await tx.skill.findUnique({ where: { id } });
    if (!skill) throw AppError.notFound('Skill not found');
    if (skill.status === input.status) throw AppError.badRequest(`Skill is already ${input.status.toLowerCase()}`);

    const updated = await tx.skill.update({ where: { id }, data: { status: input.status } });
    await recordAudit(
      {
        actor,
        action: AuditAction.SKILL_STATUS_CHANGED,
        entityType: 'Skill',
        entityId: id,
        reason: input.reason ?? null,
        metadata: { from: skill.status, to: input.status },
        meta,
      },
      tx,
    );
    return toSkillDto(updated);
  });
}
