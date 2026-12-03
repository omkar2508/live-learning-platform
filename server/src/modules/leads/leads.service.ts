import { DemoBookingStatus, EnrollmentStatus, LeadSourceStatus, LeadStatus, SkillStatus, type Prisma } from '@prisma/client';
import { AuditAction, recordAudit } from '../../common/audit/audit.service.js';
import { AppError, ErrorCode } from '../../common/errors.js';
import { pageArgs, pageMeta } from '../../common/pagination.js';
import { deriveRoles } from '../../common/rbac/roles.js';
import type { RequestMeta } from '../../common/request-meta.js';
import type { AuthContext } from '../../common/types.js';
import { env } from '../../config/env.js';
import { prisma, type TransactionClient } from '../../database/prisma.js';
import { addDays, startOfDayUtc } from '../../utils/time.js';
import { userNames } from '../enrollments/enrollments.service.js';
import { studentCode } from '../students/student.mapper.js';
import { followUpBoundaries, followUpState, leadCode, MANUAL_TRANSITIONS, OPEN_STATUSES } from './lead.rules.js';
import type { CreateInteractionInput, CreateLeadInput, LeadStatusInput, ListLeadsQuery, UpdateLeadInput } from './leads.schemas.js';

// ---------------------------------------------------------------------------
// Lead sources (configurable catalog)
// ---------------------------------------------------------------------------

const slugify = (name: string) => name.trim().toLowerCase().replace(/\s+/g, '-');

export async function listLeadSources(includeInactive: boolean) {
  return prisma.leadSource.findMany({
    where: includeInactive ? {} : { status: LeadSourceStatus.ACTIVE },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    select: { id: true, name: true, status: true, sortOrder: true },
  });
}

export async function createLeadSource(actor: AuthContext, input: { name: string; sortOrder?: number }, meta: RequestMeta) {
  const slug = slugify(input.name);
  if (await prisma.leadSource.findUnique({ where: { slug } })) throw AppError.conflict('A lead source with this name already exists');
  return prisma.$transaction(async (tx) => {
    const source = await tx.leadSource.create({ data: { name: input.name, slug, sortOrder: input.sortOrder ?? 100 } });
    await recordAudit({ actor, action: AuditAction.LEAD_SOURCE_CREATED, entityType: 'LeadSource', entityId: source.id, metadata: { name: source.name }, meta }, tx);
    return source;
  });
}

export async function updateLeadSource(
  actor: AuthContext,
  id: string,
  input: { name?: string; status?: LeadSourceStatus; sortOrder?: number },
  meta: RequestMeta,
) {
  return prisma.$transaction(async (tx) => {
    const source = await tx.leadSource.findUnique({ where: { id } });
    if (!source) throw AppError.notFound('Lead source not found');
    if (input.name) {
      const clash = await tx.leadSource.findUnique({ where: { slug: slugify(input.name) } });
      if (clash && clash.id !== id) throw AppError.conflict('A lead source with this name already exists');
    }
    const updated = await tx.leadSource.update({
      where: { id },
      data: { ...(input.name ? { name: input.name, slug: slugify(input.name) } : {}), ...(input.status ? { status: input.status } : {}), ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}) },
    });
    await recordAudit({ actor, action: AuditAction.LEAD_SOURCE_UPDATED, entityType: 'LeadSource', entityId: id, metadata: input, meta }, tx);
    return updated;
  });
}

// ---------------------------------------------------------------------------
// Mapping
// ---------------------------------------------------------------------------

const leadListInclude = {
  interestedSkill: { select: { id: true, name: true } },
  source: { select: { id: true, name: true } },
} satisfies Prisma.LeadInclude;

type LeadRow = Prisma.LeadGetPayload<{ include: typeof leadListInclude }>;

function toLeadListItem(l: LeadRow) {
  return {
    id: l.id,
    code: leadCode(l.id),
    fullName: l.fullName,
    phone: l.phone,
    email: l.email,
    interestedSkill: l.interestedSkill,
    source: l.source,
    status: l.status,
    lastContactAt: l.lastContactAt,
    nextFollowUpAt: l.nextFollowUpAt,
    followUpState: followUpState(l.status, l.nextFollowUpAt),
    createdAt: l.createdAt,
    updatedAt: l.updatedAt,
  };
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

function followUpFilter(bucket: ListLeadsQuery['followUp']): Prisma.LeadWhereInput {
  if (!bucket) return {};
  if (bucket === 'none') return { nextFollowUpAt: null };
  const { todayStart, tomorrowStart } = followUpBoundaries();
  const open = { status: { in: OPEN_STATUSES } };
  if (bucket === 'overdue') return { ...open, nextFollowUpAt: { lt: todayStart } };
  if (bucket === 'today') return { ...open, nextFollowUpAt: { gte: todayStart, lt: tomorrowStart } };
  return { ...open, nextFollowUpAt: { gte: tomorrowStart } };
}

/** Inclusive calendar-date range evaluated in the school time zone. */
function dateRange(from?: string, to?: string) {
  if (!from && !to) return undefined;
  return {
    ...(from ? { gte: startOfDayUtc(from, env.SCHOOL_TIMEZONE) } : {}),
    ...(to ? { lt: startOfDayUtc(addDays(to, 1), env.SCHOOL_TIMEZONE) } : {}),
  };
}

export async function listLeads(query: ListLeadsQuery) {
  const digits = query.search?.replace(/\D/g, '') ?? '';
  const followRange = dateRange(query.followUpFrom, query.followUpTo);
  const createdRange = dateRange(query.createdFrom, query.createdTo);
  const where: Prisma.LeadWhereInput = {
    AND: [
      query.status ? { status: query.status } : {},
      query.skillId ? { interestedSkillId: query.skillId } : {},
      query.sourceId ? { sourceId: query.sourceId } : {},
      followUpFilter(query.followUp),
      followRange ? { nextFollowUpAt: followRange } : {},
      createdRange ? { createdAt: createdRange } : {},
      query.search
        ? {
            OR: [
              { fullName: { contains: query.search, mode: 'insensitive' } },
              { email: { contains: query.search, mode: 'insensitive' } },
              ...(digits.length >= 3 ? [{ phone: { contains: digits } }] : []),
            ],
          }
        : {},
    ],
  };
  const orderBy: Prisma.LeadOrderByWithRelationInput[] =
    query.sort === 'nextFollowUpAt'
      ? [{ nextFollowUpAt: { sort: query.order, nulls: 'last' } }, { createdAt: 'desc' }]
      : [{ createdAt: query.order }];

  const [total, rows] = await prisma.$transaction([
    prisma.lead.count({ where }),
    prisma.lead.findMany({ where, include: leadListInclude, orderBy, ...pageArgs(query) }),
  ]);
  return { data: rows.map(toLeadListItem), meta: pageMeta(query, total) };
}

/** Dashboard counters. Follow-up buckets only count open leads. */
export async function leadSummary() {
  const { todayStart, tomorrowStart } = followUpBoundaries();
  const [byStatus, total, dueToday, overdue] = await prisma.$transaction([
    prisma.lead.groupBy({ by: ['status'], _count: { _all: true }, orderBy: { status: 'asc' } }),
    prisma.lead.count(),
    prisma.lead.count({ where: { status: { in: OPEN_STATUSES }, nextFollowUpAt: { gte: todayStart, lt: tomorrowStart } } }),
    prisma.lead.count({ where: { status: { in: OPEN_STATUSES }, nextFollowUpAt: { lt: todayStart } } }),
  ]);
  const counts = Object.fromEntries(Object.values(LeadStatus).map((s) => [s, 0])) as Record<LeadStatus, number>;
  for (const row of byStatus) counts[row.status] = (row._count as { _all: number })._all;
  return { total, byStatus: counts, followUpsDueToday: dueToday, overdueFollowUps: overdue };
}

/** Derived (never stored) pending operational steps of a converted lead's enrollment. */
export async function pendingConversionSteps(db: TransactionClient | typeof prisma, enrollmentId: string | null) {
  if (!enrollmentId) return [];
  const enrollment = await db.enrollment.findUnique({
    where: { id: enrollmentId },
    select: {
      status: true,
      teacherAssignments: { where: { endAt: null }, select: { id: true } },
      batchMemberships: { where: { endAt: null }, select: { id: true } },
    },
  });
  if (!enrollment || enrollment.status !== EnrollmentStatus.ACTIVE) return [];
  const steps: ('TEACHER_ASSIGNMENT' | 'BATCH_MEMBERSHIP')[] = [];
  if (enrollment.teacherAssignments.length === 0) steps.push('TEACHER_ASSIGNMENT');
  if (enrollment.batchMemberships.length === 0) steps.push('BATCH_MEMBERSHIP');
  return steps;
}

export async function getLead(id: string) {
  const lead = await prisma.lead.findUnique({
    where: { id },
    include: {
      ...leadListInclude,
      statusChanges: { orderBy: { createdAt: 'desc' } },
      convertedStudentProfile: { include: { user: { select: { fullName: true } } } },
      demoBookings: {
        orderBy: { bookedAt: 'desc' },
        include: {
          demoSlot: { include: { skill: { select: { name: true } }, mainTeacher: { include: { user: { select: { fullName: true } } } } } },
          evaluation: { include: { recommendedSubTeacher: { include: { user: { select: { fullName: true } } } } } },
        },
      },
    },
  });
  if (!lead) throw AppError.notFound('Lead not found');

  const names = await userNames(prisma, [lead.createdByUserId, ...lead.statusChanges.map((c) => c.changedByUserId)]);
  // Identity hint for conversion: is there already a person with this phone?
  const existingUser = await prisma.user.findUnique({
    where: { phone: lead.phone },
    include: { adminProfile: { select: { id: true } }, teacherProfile: { select: { isMainTeacher: true } }, studentProfile: { select: { id: true } } },
  });

  return {
    ...toLeadListItem(lead),
    notes: lead.notes,
    closedReason: lead.closedReason,
    createdBy: { userId: lead.createdByUserId, fullName: names.get(lead.createdByUserId) ?? 'Unknown' },
    statusHistory: lead.statusChanges.map((c) => ({
      id: c.id,
      fromStatus: c.fromStatus,
      toStatus: c.toStatus,
      reason: c.reason,
      changedBy: { userId: c.changedByUserId, fullName: names.get(c.changedByUserId) ?? 'Unknown' },
      createdAt: c.createdAt,
    })),
    bookings: lead.demoBookings.map((b) => ({
      id: b.id,
      status: b.status,
      bookedAt: b.bookedAt,
      cancelReason: b.cancelReason,
      slot: {
        id: b.demoSlot.id,
        skill: b.demoSlot.skill.name,
        scheduledStartAt: b.demoSlot.scheduledStartAt,
        durationMinutes: b.demoSlot.durationMinutes,
        timezone: b.demoSlot.timezone,
        status: b.demoSlot.status,
        mainTeacher: b.demoSlot.mainTeacher.user.fullName,
      },
      evaluation: b.evaluation
        ? {
            id: b.evaluation.id,
            evaluationStatus: b.evaluation.evaluationStatus,
            skillLevel: b.evaluation.skillLevel,
            recommendation: b.evaluation.recommendation,
            recommendedSubTeacher: b.evaluation.recommendedSubTeacher
              ? { teacherProfileId: b.evaluation.recommendedSubTeacher.id, fullName: b.evaluation.recommendedSubTeacher.user.fullName }
              : null,
            evaluatedAt: b.evaluation.evaluatedAt,
          }
        : null,
    })),
    conversion: lead.convertedAt
      ? {
          convertedAt: lead.convertedAt,
          studentProfileId: lead.convertedStudentProfileId,
          studentCode: lead.convertedStudentProfileId ? studentCode(lead.convertedStudentProfileId) : null,
          studentName: lead.convertedStudentProfile?.user.fullName ?? null,
          enrollmentId: lead.convertedEnrollmentId,
          pendingSteps: await pendingConversionSteps(prisma, lead.convertedEnrollmentId),
        }
      : null,
    existingIdentity: existingUser
      ? {
          userId: existingUser.id,
          fullName: existingUser.fullName,
          roles: deriveRoles(existingUser),
          studentProfileId: existingUser.studentProfile?.id ?? null,
        }
      : null,
  };
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

async function assertActiveSkill(db: TransactionClient | typeof prisma, skillId: string) {
  const skill = await db.skill.findUnique({ where: { id: skillId } });
  if (!skill) throw AppError.badRequest('Interested skill does not exist', [{ path: 'interestedSkillId', message: 'Unknown skill' }]);
  if (skill.status !== SkillStatus.ACTIVE) throw new AppError(409, ErrorCode.SKILL_INACTIVE, `${skill.name} is not currently offered`);
}

async function assertActiveSource(db: TransactionClient | typeof prisma, sourceId: string) {
  const source = await db.leadSource.findUnique({ where: { id: sourceId } });
  if (!source || source.status !== LeadSourceStatus.ACTIVE) {
    throw AppError.badRequest('Lead source is not valid', [{ path: 'sourceId', message: 'Unknown or inactive source' }]);
  }
}

/** One live lead per phone: an existing open or closed lead must be updated/reopened instead. */
async function assertNoOpenLead(db: TransactionClient | typeof prisma, phone: string, exceptId?: string) {
  const existing = await db.lead.findFirst({
    where: { phone, status: { not: LeadStatus.CONVERTED }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true, status: true, fullName: true },
  });
  if (existing) {
    throw new AppError(409, ErrorCode.LEAD_ALREADY_EXISTS, `A lead for this phone number already exists (${existing.fullName}, ${existing.status})`, {
      leadId: existing.id,
      status: existing.status,
    });
  }
}

/** Records a status change + history. Workflow callers (booking, evaluation, conversion) skip the manual-transition check. */
export async function changeLeadStatus(
  tx: TransactionClient,
  leadId: string,
  from: LeadStatus,
  to: LeadStatus,
  actorUserId: string,
  reason: string | null,
  extra: Prisma.LeadUpdateInput = {},
) {
  await tx.lead.update({
    where: { id: leadId },
    data: {
      ...extra,
      status: to,
      ...(to === LeadStatus.CLOSED ? { closedReason: reason } : {}),
      statusChanges: { create: { fromStatus: from, toStatus: to, reason, changedByUserId: actorUserId } },
    },
  });
}

export async function createLead(actor: AuthContext, input: CreateLeadInput, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    await assertActiveSkill(tx, input.interestedSkillId);
    await assertActiveSource(tx, input.sourceId);
    await assertNoOpenLead(tx, input.phone);
    const lead = await tx.lead.create({
      data: {
        fullName: input.fullName,
        phone: input.phone,
        email: input.email ?? null,
        interestedSkillId: input.interestedSkillId,
        sourceId: input.sourceId,
        notes: input.notes ?? null,
        nextFollowUpAt: input.nextFollowUpAt ?? null,
        createdByUserId: actor.userId,
        statusChanges: { create: { fromStatus: null, toStatus: LeadStatus.NEW, reason: 'Enquiry created', changedByUserId: actor.userId } },
      },
      include: leadListInclude,
    });
    await recordAudit({ actor, action: AuditAction.LEAD_CREATED, entityType: 'Lead', entityId: lead.id, meta }, tx);
    return toLeadListItem(lead);
  });
}

export async function updateLead(actor: AuthContext, id: string, input: UpdateLeadInput, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    const lead = await tx.lead.findUnique({ where: { id } });
    if (!lead) throw AppError.notFound('Lead not found');
    if (lead.status === LeadStatus.CONVERTED && (input.phone || input.interestedSkillId)) {
      throw AppError.conflict('Phone and interested skill of a converted lead cannot change');
    }
    if (input.interestedSkillId && input.interestedSkillId !== lead.interestedSkillId) {
      await assertActiveSkill(tx, input.interestedSkillId);
      const live = await tx.demoBooking.count({ where: { leadId: id, status: DemoBookingStatus.BOOKED } });
      if (live > 0) throw AppError.conflict('Cancel the booked demo before changing the interested skill');
    }
    if (input.sourceId && input.sourceId !== lead.sourceId) await assertActiveSource(tx, input.sourceId);
    if (input.phone && input.phone !== lead.phone) await assertNoOpenLead(tx, input.phone, id);

    const updated = await tx.lead.update({
      where: { id },
      data: {
        ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.email !== undefined ? { email: input.email } : {}),
        ...(input.interestedSkillId !== undefined ? { interestedSkillId: input.interestedSkillId } : {}),
        ...(input.sourceId !== undefined ? { sourceId: input.sourceId } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        ...(input.nextFollowUpAt !== undefined ? { nextFollowUpAt: input.nextFollowUpAt } : {}),
      },
      include: leadListInclude,
    });
    await recordAudit(
      { actor, action: AuditAction.LEAD_UPDATED, entityType: 'Lead', entityId: id, metadata: { changedFields: Object.keys(input).filter((k) => input[k as keyof UpdateLeadInput] !== undefined) }, meta },
      tx,
    );
    return toLeadListItem(updated);
  });
}

/** Manual lifecycle change, validated against MANUAL_TRANSITIONS. */
export async function setLeadStatus(actor: AuthContext, id: string, input: LeadStatusInput, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM leads WHERE id = ${id}::uuid FOR UPDATE`;
    const lead = await tx.lead.findUnique({ where: { id } });
    if (!lead) throw AppError.notFound('Lead not found');
    if (!MANUAL_TRANSITIONS[lead.status].includes(input.status)) {
      throw new AppError(409, ErrorCode.INVALID_STATUS_TRANSITION, `A lead cannot move from ${lead.status} to ${input.status}`, {
        allowed: MANUAL_TRANSITIONS[lead.status],
      });
    }
    const liveBookings = await tx.demoBooking.count({ where: { leadId: id, status: DemoBookingStatus.BOOKED } });
    if (liveBookings > 0) {
      throw new AppError(409, ErrorCode.INVALID_STATUS_TRANSITION, 'The lead has a booked demo. Cancel the booking first.');
    }
    await changeLeadStatus(tx, id, lead.status, input.status, actor.userId, input.reason ?? null);
    await recordAudit(
      { actor, action: AuditAction.LEAD_STATUS_CHANGED, entityType: 'Lead', entityId: id, reason: input.reason ?? null, metadata: { from: lead.status, to: input.status }, meta },
      tx,
    );
    return toLeadListItem(await tx.lead.findUniqueOrThrow({ where: { id }, include: leadListInclude }));
  });
}

export async function listInteractions(leadId: string) {
  const lead = await prisma.lead.findUnique({ where: { id: leadId }, select: { id: true } });
  if (!lead) throw AppError.notFound('Lead not found');
  const rows = await prisma.leadInteraction.findMany({ where: { leadId }, orderBy: [{ interactionDate: 'desc' }, { createdAt: 'desc' }] });
  const names = await userNames(prisma, rows.map((r) => r.createdByUserId));
  return rows.map((r) => ({
    id: r.id,
    interactionType: r.interactionType,
    interactionDate: r.interactionDate,
    notes: r.notes,
    nextFollowUpAt: r.nextFollowUpAt,
    createdBy: { userId: r.createdByUserId, fullName: names.get(r.createdByUserId) ?? 'Unknown' },
    createdAt: r.createdAt,
  }));
}

/**
 * Appends a follow-up record (never edits old ones), updates last-contact and the next
 * follow-up on the lead, and moves a NEW lead to CONTACTED.
 */
export async function recordInteraction(actor: AuthContext, leadId: string, input: CreateInteractionInput, meta: RequestMeta) {
  const interactionDate = input.interactionDate ?? new Date();
  if (interactionDate.getTime() > Date.now() + 60_000) throw AppError.badRequest('Interaction date cannot be in the future');
  if (input.nextFollowUpAt && input.nextFollowUpAt <= interactionDate) {
    throw AppError.badRequest('Next follow-up must be after the interaction');
  }

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM leads WHERE id = ${leadId}::uuid FOR UPDATE`;
    const lead = await tx.lead.findUnique({ where: { id: leadId } });
    if (!lead) throw AppError.notFound('Lead not found');

    const interaction = await tx.leadInteraction.create({
      data: {
        leadId,
        interactionType: input.interactionType,
        interactionDate,
        notes: input.notes,
        nextFollowUpAt: input.nextFollowUpAt ?? null,
        createdByUserId: actor.userId,
      },
    });
    const lastContactAt = !lead.lastContactAt || interactionDate > lead.lastContactAt ? interactionDate : lead.lastContactAt;
    await tx.lead.update({ where: { id: leadId }, data: { lastContactAt, nextFollowUpAt: input.nextFollowUpAt ?? null } });
    if (lead.status === LeadStatus.NEW) {
      await changeLeadStatus(tx, leadId, LeadStatus.NEW, LeadStatus.CONTACTED, actor.userId, 'First interaction recorded');
    }
    await recordAudit(
      { actor, action: AuditAction.LEAD_INTERACTION_RECORDED, entityType: 'Lead', entityId: leadId, metadata: { interactionId: interaction.id, type: input.interactionType }, meta },
      tx,
    );
    return interaction;
  });
}
