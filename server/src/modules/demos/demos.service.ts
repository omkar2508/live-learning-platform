import { DemoBookingStatus, DemoMode, DemoSlotStatus, LeadStatus, Prisma, SkillStatus } from '@prisma/client';
import { AuditAction, recordAudit } from '../../common/audit/audit.service.js';
import { AppError, ErrorCode } from '../../common/errors.js';
import { pageArgs, pageMeta } from '../../common/pagination.js';
import { hasAnyRole, Role } from '../../common/rbac/roles.js';
import type { RequestMeta } from '../../common/request-meta.js';
import type { AuthContext } from '../../common/types.js';
import { env } from '../../config/env.js';
import { prisma, type TransactionClient } from '../../database/prisma.js';
import { utcToZoned, zonedTimeToUtc } from '../../utils/time.js';
import { BOOKABLE_STATUSES, leadCode } from '../leads/lead.rules.js';
import { changeLeadStatus } from '../leads/leads.service.js';
import { assertEligibleTeacher } from '../teachers/teacher-eligibility.js';
import type {
  CreateBookingInput,
  CreateDemoSlotInput,
  CreateEvaluationInput,
  ListBookingsQuery,
  ListDemoSlotsQuery,
  UpdateBookingInput,
  UpdateDemoSlotInput,
} from './demos.schemas.js';

const LIVE_BOOKING: DemoBookingStatus[] = [DemoBookingStatus.BOOKED, DemoBookingStatus.ATTENDED, DemoBookingStatus.ABSENT];

const isAdmin = (actor: AuthContext) => hasAnyRole(actor.roles, Role.ADMIN);

/** Main Teachers only see and act on the demos they conduct. */
function slotScope(actor: AuthContext): Prisma.DemoSlotWhereInput {
  if (isAdmin(actor)) return {};
  if (actor.teacherProfileId) return { mainTeacherProfileId: actor.teacherProfileId };
  return { id: { in: [] } };
}

const slotInclude = {
  skill: { select: { id: true, name: true } },
  mainTeacher: { include: { user: { select: { fullName: true } } } },
  _count: { select: { bookings: { where: { status: { in: LIVE_BOOKING } } } } },
} satisfies Prisma.DemoSlotInclude;

type SlotRow = Prisma.DemoSlotGetPayload<{ include: typeof slotInclude }>;

function toSlotDto(s: SlotRow) {
  const local = utcToZoned(s.scheduledStartAt, s.timezone);
  const booked = s._count.bookings;
  return {
    id: s.id,
    skill: s.skill,
    mainTeacher: { teacherProfileId: s.mainTeacherProfileId, fullName: s.mainTeacher.user.fullName },
    scheduledStartAt: s.scheduledStartAt,
    scheduledEndAt: new Date(s.scheduledStartAt.getTime() + s.durationMinutes * 60_000),
    localDate: local.date,
    localStartTime: local.time,
    timezone: s.timezone,
    durationMinutes: s.durationMinutes,
    mode: s.mode,
    capacity: s.capacity,
    booked,
    available: s.status === DemoSlotStatus.SCHEDULED ? Math.max(0, s.capacity - booked) : 0,
    status: s.status,
    notes: s.notes,
    cancelReason: s.cancelReason,
    createdAt: s.createdAt,
  };
}

async function loadSlot(db: TransactionClient | typeof prisma, id: string) {
  return db.demoSlot.findUniqueOrThrow({ where: { id }, include: slotInclude });
}

/** A Main Teacher cannot conduct two demos at once. */
async function assertNoTeacherOverlap(db: TransactionClient, teacherProfileId: string, start: Date, minutes: number, exceptId?: string) {
  const end = new Date(start.getTime() + minutes * 60_000);
  const candidates = await db.demoSlot.findMany({
    where: {
      mainTeacherProfileId: teacherProfileId,
      status: DemoSlotStatus.SCHEDULED,
      scheduledStartAt: { lt: end, gte: new Date(start.getTime() - 240 * 60_000) },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { scheduledStartAt: true, durationMinutes: true },
  });
  const clash = candidates.some((c) => c.scheduledStartAt.getTime() + c.durationMinutes * 60_000 > start.getTime());
  if (clash) throw new AppError(409, ErrorCode.SCHEDULE_CONFLICT, 'The Main Teacher already has a demo at this time');
}

async function assertActiveSkill(db: TransactionClient, skillId: string) {
  const skill = await db.skill.findUnique({ where: { id: skillId } });
  if (!skill) throw AppError.badRequest('Skill does not exist');
  if (skill.status !== SkillStatus.ACTIVE) throw new AppError(409, ErrorCode.SKILL_INACTIVE, `${skill.name} is inactive`);
}

// ---------------------------------------------------------------------------
// Demo slots
// ---------------------------------------------------------------------------

export async function listDemoSlots(actor: AuthContext, query: ListDemoSlotsQuery) {
  const where: Prisma.DemoSlotWhereInput = {
    AND: [
      slotScope(actor),
      query.status ? { status: query.status } : {},
      query.skillId ? { skillId: query.skillId } : {},
      query.teacherProfileId ? { mainTeacherProfileId: query.teacherProfileId } : {},
      query.from || query.to ? { scheduledStartAt: { ...(query.from ? { gte: query.from } : {}), ...(query.to ? { lt: query.to } : {}) } } : {},
      query.available ? { status: DemoSlotStatus.SCHEDULED, scheduledStartAt: { gt: new Date() } } : {},
    ],
  };
  const [total, rows] = await prisma.$transaction([
    prisma.demoSlot.count({ where }),
    prisma.demoSlot.findMany({ where, include: slotInclude, orderBy: { scheduledStartAt: 'asc' }, ...pageArgs(query) }),
  ]);
  let data = rows.map(toSlotDto);
  if (query.available) data = data.filter((s) => s.available > 0);
  return { data, meta: pageMeta(query, total) };
}

export async function getDemoSlot(actor: AuthContext, id: string) {
  const slot = await prisma.demoSlot.findFirst({ where: { id, ...slotScope(actor) }, include: slotInclude });
  if (!slot) {
    if (await prisma.demoSlot.count({ where: { id } })) throw AppError.forbidden();
    throw AppError.notFound('Demo slot not found');
  }
  const bookings = await prisma.demoBooking.findMany({
    where: { demoSlotId: id },
    orderBy: { bookedAt: 'asc' },
    include: { lead: { select: { id: true, fullName: true, phone: true, status: true } }, evaluation: { select: { id: true, evaluationStatus: true } } },
  });
  return {
    ...toSlotDto(slot),
    bookings: bookings.map((b) => ({
      id: b.id,
      status: b.status,
      bookedAt: b.bookedAt,
      notes: b.notes,
      cancelReason: b.cancelReason,
      lead: { id: b.lead.id, code: leadCode(b.lead.id), fullName: b.lead.fullName, phone: b.lead.phone, status: b.lead.status },
      evaluation: b.evaluation,
    })),
  };
}

export async function createDemoSlot(actor: AuthContext, input: CreateDemoSlotInput, meta: RequestMeta) {
  const timezone = input.timezone ?? env.SCHOOL_TIMEZONE;
  const start = zonedTimeToUtc(input.date, input.startTime, timezone);
  if (start <= new Date()) throw AppError.badRequest('A demo slot must be in the future');

  return prisma.$transaction(async (tx) => {
    await assertActiveSkill(tx, input.skillId);
    await assertEligibleTeacher(tx, input.mainTeacherProfileId, input.skillId, { requireMainTeacher: true, label: 'Main Teacher' });
    await assertNoTeacherOverlap(tx, input.mainTeacherProfileId, start, input.durationMinutes);
    const slot = await tx.demoSlot.create({
      data: {
        skillId: input.skillId,
        mainTeacherProfileId: input.mainTeacherProfileId,
        scheduledStartAt: start,
        durationMinutes: input.durationMinutes,
        mode: input.mode,
        capacity: input.mode === DemoMode.ONE_TO_ONE ? 1 : input.capacity,
        timezone,
        notes: input.notes ?? null,
        createdByUserId: actor.userId,
      },
    });
    await recordAudit({ actor, action: AuditAction.DEMO_SLOT_CREATED, entityType: 'DemoSlot', entityId: slot.id, meta }, tx);
    return toSlotDto(await loadSlot(tx, slot.id));
  });
}

export async function updateDemoSlot(actor: AuthContext, id: string, input: UpdateDemoSlotInput, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM demo_slots WHERE id = ${id}::uuid FOR UPDATE`;
    const slot = await tx.demoSlot.findUnique({ where: { id } });
    if (!slot) throw AppError.notFound('Demo slot not found');
    if (slot.status !== DemoSlotStatus.SCHEDULED) throw AppError.conflict('Only scheduled demo slots can be edited');

    const live = await tx.demoBooking.count({ where: { demoSlotId: id, status: { in: LIVE_BOOKING } } });
    const skillId = input.skillId ?? slot.skillId;
    const teacherId = input.mainTeacherProfileId ?? slot.mainTeacherProfileId;
    const mode = input.mode ?? slot.mode;
    const capacity = mode === DemoMode.ONE_TO_ONE ? 1 : (input.capacity ?? slot.capacity);
    const timezone = input.timezone ?? slot.timezone;
    const local = utcToZoned(slot.scheduledStartAt, slot.timezone);
    const start = zonedTimeToUtc(input.date ?? local.date, input.startTime ?? local.time, timezone);
    const duration = input.durationMinutes ?? slot.durationMinutes;

    if (input.skillId && input.skillId !== slot.skillId) {
      if (live > 0) throw AppError.conflict('The skill of a slot with bookings cannot change');
      await assertActiveSkill(tx, input.skillId);
    }
    if (mode === DemoMode.ONE_TO_ONE && input.capacity !== undefined && input.capacity !== 1) {
      throw AppError.badRequest('One-to-one demos have a capacity of 1');
    }
    if (capacity < live) throw AppError.conflict(`Capacity cannot be lower than the ${live} existing booking(s)`);
    if (start.getTime() !== slot.scheduledStartAt.getTime() && start <= new Date()) throw AppError.badRequest('A demo slot must be in the future');
    if (input.skillId || input.mainTeacherProfileId) {
      await assertEligibleTeacher(tx, teacherId, skillId, { requireMainTeacher: true, label: 'Main Teacher' });
    }
    await assertNoTeacherOverlap(tx, teacherId, start, duration, id);

    await tx.demoSlot.update({
      where: { id },
      data: {
        skillId,
        mainTeacherProfileId: teacherId,
        mode,
        capacity,
        timezone,
        scheduledStartAt: start,
        durationMinutes: duration,
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
      },
    });
    await recordAudit(
      { actor, action: AuditAction.DEMO_SLOT_UPDATED, entityType: 'DemoSlot', entityId: id, metadata: { changedFields: Object.keys(input) }, meta },
      tx,
    );
    return toSlotDto(await loadSlot(tx, id));
  });
}

/** Leads whose only live booking was cancelled go back to CONTACTED. */
async function revertLeadIfNoLiveBooking(tx: TransactionClient, leadId: string, actorUserId: string, reason: string) {
  const lead = await tx.lead.findUniqueOrThrow({ where: { id: leadId } });
  if (lead.status !== LeadStatus.DEMO_BOOKED) return;
  const stillBooked = await tx.demoBooking.count({ where: { leadId, status: DemoBookingStatus.BOOKED } });
  if (stillBooked === 0) await changeLeadStatus(tx, leadId, LeadStatus.DEMO_BOOKED, LeadStatus.CONTACTED, actorUserId, reason);
}

/** COMPLETED (after the start time) or CANCELLED (cancels live bookings, history kept). */
export async function setDemoSlotStatus(actor: AuthContext, id: string, input: { status: 'COMPLETED' | 'CANCELLED'; reason?: string }, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM demo_slots WHERE id = ${id}::uuid FOR UPDATE`;
    const slot = await tx.demoSlot.findUnique({ where: { id } });
    if (!slot) throw AppError.notFound('Demo slot not found');
    if (slot.status !== DemoSlotStatus.SCHEDULED) throw new AppError(409, ErrorCode.INVALID_STATUS_TRANSITION, `Slot is already ${slot.status.toLowerCase()}`);

    if (input.status === DemoSlotStatus.COMPLETED && slot.scheduledStartAt > new Date()) {
      throw AppError.badRequest('A demo can only be completed after it has started');
    }
    if (input.status === DemoSlotStatus.CANCELLED) {
      if (!input.reason) throw AppError.badRequest('A reason is required to cancel a demo slot');
      const booked = await tx.demoBooking.findMany({ where: { demoSlotId: id, status: DemoBookingStatus.BOOKED } });
      for (const b of booked) {
        await tx.demoBooking.update({
          where: { id: b.id },
          data: { status: DemoBookingStatus.CANCELLED, cancelledAt: new Date(), cancelReason: `Demo slot cancelled: ${input.reason}`, activeKey: null },
        });
        await revertLeadIfNoLiveBooking(tx, b.leadId, actor.userId, 'Demo slot cancelled');
      }
    }
    await tx.demoSlot.update({
      where: { id },
      data: { status: input.status, ...(input.status === DemoSlotStatus.CANCELLED ? { cancelReason: input.reason ?? null } : {}) },
    });
    await recordAudit(
      { actor, action: AuditAction.DEMO_SLOT_STATUS_CHANGED, entityType: 'DemoSlot', entityId: id, reason: input.reason ?? null, metadata: { to: input.status }, meta },
      tx,
    );
    return toSlotDto(await loadSlot(tx, id));
  });
}

// ---------------------------------------------------------------------------
// Bookings
// ---------------------------------------------------------------------------

const bookingInclude = {
  lead: { select: { id: true, fullName: true, phone: true, status: true } },
  demoSlot: { include: slotInclude },
  evaluation: { select: { id: true, evaluationStatus: true } },
} satisfies Prisma.DemoBookingInclude;

type BookingRow = Prisma.DemoBookingGetPayload<{ include: typeof bookingInclude }>;

function toBookingDto(b: BookingRow) {
  return {
    id: b.id,
    status: b.status,
    bookedAt: b.bookedAt,
    notes: b.notes,
    cancelledAt: b.cancelledAt,
    cancelReason: b.cancelReason,
    lead: { id: b.lead.id, code: leadCode(b.lead.id), fullName: b.lead.fullName, phone: b.lead.phone, status: b.lead.status },
    slot: toSlotDto(b.demoSlot),
    evaluation: b.evaluation,
  };
}

async function loadBookingForActor(actor: AuthContext, id: string) {
  const booking = await prisma.demoBooking.findUnique({ where: { id }, include: bookingInclude });
  if (!booking) throw AppError.notFound('Demo booking not found');
  if (!isAdmin(actor) && booking.demoSlot.mainTeacherProfileId !== actor.teacherProfileId) throw AppError.forbidden();
  return booking;
}

export async function listBookings(actor: AuthContext, query: ListBookingsQuery) {
  const where: Prisma.DemoBookingWhereInput = {
    demoSlot: slotScope(actor),
    ...(query.leadId ? { leadId: query.leadId } : {}),
    ...(query.demoSlotId ? { demoSlotId: query.demoSlotId } : {}),
    ...(query.status ? { status: query.status } : {}),
  };
  const [total, rows] = await prisma.$transaction([
    prisma.demoBooking.count({ where }),
    prisma.demoBooking.findMany({ where, include: bookingInclude, orderBy: { bookedAt: 'desc' }, ...pageArgs(query) }),
  ]);
  return { data: rows.map(toBookingDto), meta: pageMeta(query, total) };
}

export async function getBooking(actor: AuthContext, id: string) {
  return toBookingDto(await loadBookingForActor(actor, id));
}

/**
 * Books a lead into a slot (Admin). The slot row is locked so concurrent bookings are
 * serialized and capacity can never be exceeded; the active_key unique index is the
 * backstop against a duplicate booking for the same lead and slot.
 */
export async function createBooking(actor: AuthContext, input: CreateBookingInput, meta: RequestMeta) {
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM demo_slots WHERE id = ${input.demoSlotId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM leads WHERE id = ${input.leadId}::uuid FOR UPDATE`;
      const slot = await tx.demoSlot.findUnique({ where: { id: input.demoSlotId } });
      if (!slot) throw AppError.notFound('Demo slot not found');
      const lead = await tx.lead.findUnique({ where: { id: input.leadId } });
      if (!lead) throw AppError.notFound('Lead not found');

      if (slot.status !== DemoSlotStatus.SCHEDULED || slot.scheduledStartAt <= new Date()) {
        throw new AppError(409, ErrorCode.SLOT_NOT_BOOKABLE, 'This demo slot is not open for bookings');
      }
      // Duplicate checks first: they give the most specific answer for an already-booked lead.
      if (await tx.demoBooking.count({ where: { leadId: lead.id, demoSlotId: slot.id, status: { in: LIVE_BOOKING } } })) {
        throw new AppError(409, ErrorCode.DUPLICATE_BOOKING, 'This lead is already booked into this demo slot');
      }
      if (await tx.demoBooking.count({ where: { leadId: lead.id, status: DemoBookingStatus.BOOKED } })) {
        throw new AppError(409, ErrorCode.DUPLICATE_BOOKING, 'This lead already has an upcoming demo booking');
      }
      if (!BOOKABLE_STATUSES.includes(lead.status)) {
        throw new AppError(409, ErrorCode.INVALID_STATUS_TRANSITION, `A ${lead.status} lead cannot be booked into a demo`);
      }
      if (lead.interestedSkillId !== slot.skillId) {
        throw new AppError(409, ErrorCode.SKILL_MISMATCH, "The demo slot is for a different skill than the lead's interest");
      }
      const live = await tx.demoBooking.count({ where: { demoSlotId: slot.id, status: { in: LIVE_BOOKING } } });
      if (live >= slot.capacity) throw new AppError(409, ErrorCode.SLOT_FULL, 'This demo slot is full');

      const booking = await tx.demoBooking.create({
        data: {
          leadId: lead.id,
          demoSlotId: slot.id,
          bookedByUserId: actor.userId,
          notes: input.notes ?? null,
          activeKey: `${slot.id}:${lead.id}`,
        },
      });
      await changeLeadStatus(tx, lead.id, lead.status, LeadStatus.DEMO_BOOKED, actor.userId, 'Demo booked');
      await recordAudit(
        { actor, action: AuditAction.DEMO_BOOKED, entityType: 'DemoBooking', entityId: booking.id, metadata: { leadId: lead.id, demoSlotId: slot.id }, meta },
        tx,
      );
      return toBookingDto(await tx.demoBooking.findUniqueOrThrow({ where: { id: booking.id }, include: bookingInclude }));
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new AppError(409, ErrorCode.DUPLICATE_BOOKING, 'This lead is already booked into this demo slot');
    }
    throw err;
  }
}

/**
 * Attendance (ATTENDED/ABSENT) can be marked by the Admin or the slot's Main Teacher once
 * the demo has started. Cancellation and notes are Admin-only. History is never deleted.
 */
export async function updateBooking(actor: AuthContext, id: string, input: UpdateBookingInput, meta: RequestMeta) {
  const booking = await loadBookingForActor(actor, id);
  const admin = isAdmin(actor);
  if (!admin && (input.status === DemoBookingStatus.CANCELLED || input.notes !== undefined)) throw AppError.forbidden();

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM demo_bookings WHERE id = ${id}::uuid FOR UPDATE`;
    const current = await tx.demoBooking.findUniqueOrThrow({ where: { id } });
    const data: Prisma.DemoBookingUpdateInput = {};
    if (input.notes !== undefined) data.notes = input.notes;

    if (input.status) {
      if (current.status !== DemoBookingStatus.BOOKED) {
        throw new AppError(409, ErrorCode.INVALID_STATUS_TRANSITION, `A ${current.status.toLowerCase()} booking cannot change to ${input.status.toLowerCase()}`);
      }
      if (input.status !== DemoBookingStatus.CANCELLED && booking.demoSlot.scheduledStartAt > new Date()) {
        throw AppError.badRequest('Attendance can only be recorded after the demo has started');
      }
      data.status = input.status;
      if (input.status === DemoBookingStatus.CANCELLED) {
        Object.assign(data, { cancelledAt: new Date(), cancelReason: input.reason ?? null, activeKey: null });
      }
    }
    await tx.demoBooking.update({ where: { id }, data });
    if (input.status === DemoBookingStatus.CANCELLED || input.status === DemoBookingStatus.ABSENT) {
      await revertLeadIfNoLiveBooking(tx, current.leadId, actor.userId, input.status === DemoBookingStatus.ABSENT ? 'Absent from demo' : 'Demo booking cancelled');
    }
    await recordAudit(
      { actor, action: AuditAction.DEMO_BOOKING_UPDATED, entityType: 'DemoBooking', entityId: id, reason: input.reason ?? null, metadata: { from: current.status, to: input.status ?? current.status }, meta },
      tx,
    );
    return toBookingDto(await tx.demoBooking.findUniqueOrThrow({ where: { id }, include: bookingInclude }));
  });
}

// ---------------------------------------------------------------------------
// Evaluation (immutable; Main Teacher of the slot only)
// ---------------------------------------------------------------------------

const evaluationInclude = {
  evaluatedBy: { include: { user: { select: { fullName: true } } } },
  recommendedSubTeacher: { include: { user: { select: { fullName: true } } } },
} satisfies Prisma.DemoEvaluationInclude;

function toEvaluationDto(e: Prisma.DemoEvaluationGetPayload<{ include: typeof evaluationInclude }>) {
  return {
    id: e.id,
    demoBookingId: e.demoBookingId,
    evaluatedBy: { teacherProfileId: e.evaluatedByTeacherProfileId, fullName: e.evaluatedBy.user.fullName },
    evaluationStatus: e.evaluationStatus,
    skillLevel: e.skillLevel,
    learningReadiness: e.learningReadiness,
    performanceNotes: e.performanceNotes,
    recommendation: e.recommendation,
    recommendedSubTeacher: e.recommendedSubTeacher
      ? { teacherProfileId: e.recommendedSubTeacher.id, fullName: e.recommendedSubTeacher.user.fullName }
      : null,
    recommendationReason: e.recommendationReason,
    evaluatedAt: e.evaluatedAt,
  };
}

export async function getEvaluation(actor: AuthContext, bookingId: string) {
  await loadBookingForActor(actor, bookingId);
  const evaluation = await prisma.demoEvaluation.findUnique({ where: { demoBookingId: bookingId }, include: evaluationInclude });
  return evaluation ? toEvaluationDto(evaluation) : null;
}

/**
 * Records the demo evaluation. The recommended Sub-Teacher is stored only as a
 * recommendation — no TeacherAssignment is created or changed here.
 */
export async function createEvaluation(actor: AuthContext, bookingId: string, input: CreateEvaluationInput, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM demo_bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
    const booking = await tx.demoBooking.findUnique({ where: { id: bookingId }, include: { demoSlot: true, lead: true } });
    if (!booking) throw AppError.notFound('Demo booking not found');
    if (!actor.teacherProfileId || booking.demoSlot.mainTeacherProfileId !== actor.teacherProfileId) {
      throw new AppError(403, ErrorCode.FORBIDDEN, 'Only the Main Teacher who conducts this demo can evaluate it');
    }
    if (await tx.demoEvaluation.count({ where: { demoBookingId: bookingId } })) {
      throw new AppError(409, ErrorCode.EVALUATION_EXISTS, 'This demo has already been evaluated');
    }
    if (booking.status !== DemoBookingStatus.BOOKED && booking.status !== DemoBookingStatus.ATTENDED) {
      throw new AppError(409, ErrorCode.EVALUATION_NOT_ALLOWED, `A ${booking.status.toLowerCase()} booking cannot be evaluated`);
    }
    if (booking.demoSlot.status === DemoSlotStatus.CANCELLED || booking.demoSlot.scheduledStartAt > new Date()) {
      throw new AppError(409, ErrorCode.EVALUATION_NOT_ALLOWED, 'The demo can only be evaluated after it has taken place');
    }
    if (input.recommendedSubTeacherProfileId) {
      await assertEligibleTeacher(tx, input.recommendedSubTeacherProfileId, booking.demoSlot.skillId, {
        requireSubTeacher: true,
        label: 'Recommended teacher',
      });
    }

    const evaluation = await tx.demoEvaluation.create({
      data: {
        demoBookingId: bookingId,
        evaluatedByTeacherProfileId: actor.teacherProfileId,
        evaluationStatus: input.evaluationStatus,
        skillLevel: input.skillLevel,
        learningReadiness: input.learningReadiness ?? null,
        performanceNotes: input.performanceNotes,
        recommendation: input.recommendation,
        recommendedSubTeacherProfileId: input.recommendedSubTeacherProfileId ?? null,
        recommendationReason: input.recommendationReason ?? null,
      },
      include: evaluationInclude,
    });
    if (booking.status === DemoBookingStatus.BOOKED) {
      await tx.demoBooking.update({ where: { id: bookingId }, data: { status: DemoBookingStatus.ATTENDED } });
    }
    if (booking.lead.status === LeadStatus.DEMO_BOOKED) {
      await changeLeadStatus(tx, booking.leadId, LeadStatus.DEMO_BOOKED, LeadStatus.DEMO_DONE, actor.userId, 'Demo evaluated');
    }
    await recordAudit(
      {
        actor,
        action: AuditAction.DEMO_EVALUATED,
        entityType: 'DemoEvaluation',
        entityId: evaluation.id,
        metadata: { demoBookingId: bookingId, leadId: booking.leadId, evaluationStatus: input.evaluationStatus, recommendedSubTeacherProfileId: input.recommendedSubTeacherProfileId ?? null },
        meta,
      },
      tx,
    );
    return toEvaluationDto(evaluation);
  });
}
