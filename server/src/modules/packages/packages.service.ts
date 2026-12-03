import { EnrollmentStatus, ExpiryChangeType, LedgerEntryType, PackageStatus, type Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditAction, recordAudit } from '../../common/audit/audit.service.js';
import { AppError, ErrorCode } from '../../common/errors.js';
import { pageArgs, pageMeta, type PageQuery } from '../../common/pagination.js';
import { hasAnyRole, Role } from '../../common/rbac/roles.js';
import type { RequestMeta } from '../../common/request-meta.js';
import type { AuthContext } from '../../common/types.js';
import { prisma, type TransactionClient } from '../../database/prisma.js';
import { Decimal, money } from '../../utils/money.js';
import { addDays, dateToIso, isoToDate } from '../../utils/time.js';
import { resolveEnrollmentAccess, userNames } from '../enrollments/enrollments.service.js';
import { studentCode } from '../students/student.mapper.js';
import { getSetting, type PackagePolicy } from '../settings/settings.service.js';
import { financialSummaries, financialSummary } from './finance.service.js';
import { appendEntry, balances, completeIfExhausted, lockPackages } from './ledger.service.js';
import { expiryFor, packageCode, schoolToday } from './package.rules.js';

type Db = TransactionClient | typeof prisma;

const packageInclude = {
  enrollment: {
    include: {
      skill: { select: { id: true, name: true } },
      studentProfile: { include: { user: { select: { fullName: true, phone: true } } } },
    },
  },
} satisfies Prisma.PackageInclude;

type PackageRow = Prisma.PackageGetPayload<{ include: typeof packageInclude }>;

/** Entitlement view (safe for students/teachers: no money). */
function toEntitlementDto(p: PackageRow, units: { remaining: number; consumed: number; granted: number }) {
  return {
    id: p.id,
    code: packageCode(p.id),
    enrollmentId: p.enrollmentId,
    skill: p.enrollment.skill,
    unitsTotal: p.unitsTotal,
    validityDays: p.validityDays,
    unitsGranted: units.granted,
    unitsConsumed: units.consumed,
    // A pending package provides no usable units, whatever its (empty) ledger says.
    unitsRemaining: p.status === PackageStatus.PENDING ? 0 : units.remaining,
    status: p.status,
    startDate: p.startDate ? dateToIso(p.startDate) : null,
    expiryDate: p.expiryDate ? dateToIso(p.expiryDate) : null,
    activatedAt: p.activatedAt,
    completedAt: p.completedAt,
    expiredAt: p.expiredAt,
    cancelledAt: p.cancelledAt,
  };
}

async function toAdminDtos(db: Db, rows: PackageRow[]) {
  const [units, fin] = await Promise.all([balances(db, rows.map((r) => r.id)), financialSummaries(db, rows)]);
  return rows.map((p) => ({
    ...toEntitlementDto(p, units.get(p.id)!),
    student: { id: p.enrollment.studentProfileId, code: studentCode(p.enrollment.studentProfileId), fullName: p.enrollment.studentProfile.user.fullName, phone: p.enrollment.studentProfile.user.phone },
    enrollmentStatus: p.enrollment.status,
    currency: p.currency,
    amountDue: money(p.amountDue),
    financial: fin.get(p.id)!,
    activationReason: p.activationReason,
    cancelReason: p.cancelReason,
    notes: p.notes,
    policySnapshot: p.policySnapshot,
    createdAt: p.createdAt,
  }));
}

async function loadAdminDto(db: Db, id: string) {
  const row = await db.package.findUniqueOrThrow({ where: { id }, include: packageInclude });
  return (await toAdminDtos(db, [row]))[0]!;
}

async function lockPackage(tx: TransactionClient, id: string) {
  await lockPackages(tx, [id]);
  const pkg = await tx.package.findUnique({ where: { id } });
  if (!pkg) throw AppError.notFound('Package not found');
  return pkg;
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export async function listPackages(query: PageQuery & { search?: string; status?: PackageStatus; skillId?: string; expiringWithinDays?: number; enrollmentId?: string }) {
  const today = schoolToday();
  const where: Prisma.PackageWhereInput = {
    ...(query.status ? { status: query.status } : {}),
    ...(query.enrollmentId ? { enrollmentId: query.enrollmentId } : {}),
    ...(query.skillId ? { enrollment: { skillId: query.skillId } } : {}),
    ...(query.expiringWithinDays !== undefined
      ? { status: PackageStatus.ACTIVE, expiryDate: { gte: isoToDate(today), lte: isoToDate(addDays(today, query.expiringWithinDays)) } }
      : {}),
    ...(query.search
      ? {
          enrollment: {
            ...(query.skillId ? { skillId: query.skillId } : {}),
            studentProfile: {
              user: {
                OR: [
                  { fullName: { contains: query.search, mode: 'insensitive' } },
                  ...(query.search.replace(/\D/g, '').length >= 3 ? [{ phone: { contains: query.search.replace(/\D/g, '') } }] : []),
                ],
              },
            },
          },
        }
      : {}),
  };
  const [total, rows] = await prisma.$transaction([
    prisma.package.count({ where }),
    prisma.package.findMany({ where, include: packageInclude, orderBy: { createdAt: 'desc' }, ...pageArgs(query) }),
  ]);
  return { data: await toAdminDtos(prisma, rows), meta: pageMeta(query, total) };
}

export async function packageSummary() {
  const today = schoolToday();
  const [byStatus, expiringSoon, open] = await prisma.$transaction([
    prisma.package.groupBy({ by: ['status'], _count: { _all: true }, orderBy: { status: 'asc' } }),
    prisma.package.count({ where: { status: PackageStatus.ACTIVE, expiryDate: { gte: isoToDate(today), lte: isoToDate(addDays(today, 7)) } } }),
    prisma.package.findMany({ where: { status: { in: [PackageStatus.PENDING, PackageStatus.ACTIVE] } }, select: { id: true, amountDue: true } }),
  ]);
  const fin = await financialSummaries(prisma, open);
  const totalOutstanding = [...fin.values()].reduce((acc, f) => acc.plus(f.outstanding), new Decimal(0));
  const counts = Object.fromEntries(Object.values(PackageStatus).map((s) => [s, 0])) as Record<PackageStatus, number>;
  for (const r of byStatus) counts[r.status] = (r._count as { _all: number })._all;
  return {
    byStatus: counts,
    expiringWithin7Days: expiringSoon,
    openPackagesWithOutstanding: [...fin.values()].filter((f) => Number(f.outstanding) > 0).length,
    totalOutstandingOnOpenPackages: money(totalOutstanding),
    currency: 'INR',
  };
}

export async function getPackage(id: string) {
  const row = await prisma.package.findUnique({ where: { id }, include: packageInclude });
  if (!row) throw AppError.notFound('Package not found');
  const dto = (await toAdminDtos(prisma, [row]))[0]!;
  const changes = await prisma.packageExpiryChange.findMany({ where: { packageId: id }, orderBy: { createdAt: 'desc' } });
  const names = await userNames(prisma, [row.createdByUserId, row.activatedByUserId, row.cancelledByUserId, ...changes.map((c) => c.changedByUserId)]);
  return {
    ...dto,
    createdBy: { userId: row.createdByUserId, fullName: names.get(row.createdByUserId) ?? 'Unknown' },
    activatedBy: row.activatedByUserId ? { userId: row.activatedByUserId, fullName: names.get(row.activatedByUserId) ?? 'Unknown' } : null,
    cancelledBy: row.cancelledByUserId ? { userId: row.cancelledByUserId, fullName: names.get(row.cancelledByUserId) ?? 'Unknown' } : null,
    expiryHistory: changes.map((c) => ({
      id: c.id,
      previousExpiryDate: dateToIso(c.previousExpiryDate),
      newExpiryDate: dateToIso(c.newExpiryDate),
      changeType: c.changeType,
      daysExtended: c.daysExtended,
      reason: c.reason,
      changedBy: { userId: c.changedByUserId, fullName: names.get(c.changedByUserId) ?? 'Unknown' },
      createdAt: c.createdAt,
    })),
  };
}

export async function packageLedger(id: string) {
  const exists = await prisma.package.findUnique({ where: { id }, select: { id: true } });
  if (!exists) throw AppError.notFound('Package not found');
  const rows = await prisma.unitLedgerEntry.findMany({
    where: { packageId: id },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    include: { attendance: { include: { classSession: { select: { id: true, scheduledStartAt: true, timezone: true, durationMinutes: true, batch: { select: { name: true } } } } } } },
  });
  const names = await userNames(prisma, rows.map((r) => r.createdByUserId));
  let running = 0;
  return rows.map((r) => {
    running += r.unitsDelta;
    return {
      id: r.id,
      entryType: r.entryType,
      unitsDelta: r.unitsDelta,
      balanceAfter: running,
      reason: r.reason,
      referenceEntryId: r.referenceEntryId,
      attendanceId: r.attendanceId,
      session: r.attendance
        ? { id: r.attendance.classSession.id, scheduledStartAt: r.attendance.classSession.scheduledStartAt, timezone: r.attendance.classSession.timezone, durationMinutes: r.attendance.classSession.durationMinutes, batch: r.attendance.classSession.batch.name }
        : null,
      createdBy: r.createdByUserId ? { userId: r.createdByUserId, fullName: names.get(r.createdByUserId) ?? 'Unknown' } : { userId: null, fullName: 'System' },
      createdAt: r.createdAt,
    };
  });
}

/**
 * Packages of one enrollment. Admin gets everything; the student (and staff with access to
 * the enrollment) get the entitlement only — never amounts or balances due.
 */
export async function enrollmentPackages(actor: AuthContext, enrollmentId: string) {
  const { view } = await resolveEnrollmentAccess(actor, enrollmentId);
  const rows = await prisma.package.findMany({ where: { enrollmentId }, include: packageInclude, orderBy: { createdAt: 'desc' } });
  if (hasAnyRole(actor.roles, Role.ADMIN)) return toAdminDtos(prisma, rows);
  const units = await balances(prisma, rows.map((r) => r.id));
  const visible = rows.filter((r) => r.status !== PackageStatus.CANCELLED).map((r) => toEntitlementDto(r, units.get(r.id)!));
  // Sub-Teachers (via an open assignment): minimal eligibility info only.
  if (view === 'assigned') {
    return visible.map((p) => ({ id: p.id, code: p.code, status: p.status, unitsRemaining: p.unitsRemaining, expiryDate: p.expiryDate }));
  }
  return visible;
}

// ---------------------------------------------------------------------------
// Commands (Admin)
// ---------------------------------------------------------------------------

/**
 * Creates a PENDING package (no units yet — the GRANT is written on activation). Units and
 * validity default from the package policy and are snapshotted with it onto the package.
 */
export async function createPackage(
  actor: AuthContext,
  input: { enrollmentId: string; amountDue: Decimal; unitsTotal?: number | undefined; validityDays?: number | undefined; notes?: string | undefined },
  meta: RequestMeta,
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM enrollments WHERE id = ${input.enrollmentId}::uuid FOR UPDATE`;
    const enrollment = await tx.enrollment.findUnique({ where: { id: input.enrollmentId } });
    if (!enrollment) throw AppError.notFound('Enrollment not found');
    if (enrollment.status !== EnrollmentStatus.ACTIVE) throw new AppError(409, ErrorCode.ENROLLMENT_INACTIVE, 'Packages can only be created for active enrollments');
    const open = await tx.package.findUnique({ where: { openEnrollmentId: input.enrollmentId } });
    if (open) {
      throw new AppError(409, ErrorCode.OPEN_PACKAGE_EXISTS, `This enrollment already has a ${open.status.toLowerCase()} package. A new one can be created once it is completed, expired or cancelled.`, {
        packageId: open.id,
      });
    }
    const policy: PackagePolicy = await getSetting('package-policy', tx);
    if (input.unitsTotal !== undefined && input.unitsTotal !== policy.defaultUnits && !policy.allowCustomUnits) {
      throw AppError.badRequest('Custom unit counts are disabled by the package policy');
    }
    if (input.validityDays !== undefined && input.validityDays !== policy.defaultValidityDays && !policy.allowCustomValidity) {
      throw AppError.badRequest('Custom validity is disabled by the package policy');
    }
    const pkg = await tx.package.create({
      data: {
        enrollmentId: input.enrollmentId,
        unitsTotal: input.unitsTotal ?? policy.defaultUnits,
        validityDays: input.validityDays ?? policy.defaultValidityDays,
        amountDue: input.amountDue,
        notes: input.notes ?? null,
        policySnapshot: policy as unknown as Prisma.InputJsonValue,
        openEnrollmentId: input.enrollmentId,
        createdByUserId: actor.userId,
      },
    });
    await recordAudit(
      { actor, action: AuditAction.PACKAGE_CREATED, entityType: 'Package', entityId: pkg.id, metadata: { enrollmentId: input.enrollmentId, unitsTotal: pkg.unitsTotal, validityDays: pkg.validityDays, amountDue: money(pkg.amountDue) }, meta },
      tx,
    );
    return loadAdminDto(tx, pkg.id);
  });
}

/** Only a PENDING package's commercial terms can be edited (before any units exist). */
export async function updatePackage(
  actor: AuthContext,
  id: string,
  input: { amountDue?: Decimal | undefined; unitsTotal?: number | undefined; validityDays?: number | undefined; notes?: string | null | undefined; reason?: string | undefined },
  meta: RequestMeta,
) {
  return prisma.$transaction(async (tx) => {
    const pkg = await lockPackage(tx, id);
    if (pkg.status !== PackageStatus.PENDING) throw new AppError(409, ErrorCode.PACKAGE_STATE, 'Only pending packages can be edited');
    const policy = pkg.policySnapshot as unknown as PackagePolicy;
    if (input.unitsTotal !== undefined && input.unitsTotal !== pkg.unitsTotal && !policy.allowCustomUnits) throw AppError.badRequest('Custom unit counts are disabled');
    if (input.validityDays !== undefined && input.validityDays !== pkg.validityDays && !policy.allowCustomValidity) throw AppError.badRequest('Custom validity is disabled');
    await tx.package.update({
      where: { id },
      data: {
        ...(input.amountDue !== undefined ? { amountDue: input.amountDue } : {}),
        ...(input.unitsTotal !== undefined ? { unitsTotal: input.unitsTotal } : {}),
        ...(input.validityDays !== undefined ? { validityDays: input.validityDays } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
      },
    });
    await recordAudit(
      {
        actor,
        action: AuditAction.PACKAGE_UPDATED,
        entityType: 'Package',
        entityId: id,
        reason: input.reason ?? null,
        metadata: { before: { amountDue: money(pkg.amountDue), unitsTotal: pkg.unitsTotal, validityDays: pkg.validityDays }, changed: Object.keys(input).filter((k) => k !== 'reason') },
        meta,
      },
      tx,
    );
    return loadAdminDto(tx, id);
  });
}

/**
 * Explicit activation: sets the inclusive validity window and writes the single GRANT
 * entry (idempotency key `grant:<id>`). Activating without full payment requires a reason;
 * the outstanding amount is untouched (financial state stays derived).
 */
export async function activatePackage(actor: AuthContext, id: string, input: { startDate?: string | undefined; reason?: string | undefined }, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    const pkg = await lockPackage(tx, id);
    if (pkg.status !== PackageStatus.PENDING) throw new AppError(409, ErrorCode.PACKAGE_STATE, `Only pending packages can be activated (this one is ${pkg.status.toLowerCase()})`);
    const enrollment = await tx.enrollment.findUniqueOrThrow({ where: { id: pkg.enrollmentId } });
    if (enrollment.status !== EnrollmentStatus.ACTIVE) throw new AppError(409, ErrorCode.ENROLLMENT_INACTIVE, 'The enrollment is inactive');

    const today = schoolToday();
    const startDate = input.startDate ?? today;
    if (startDate < addDays(today, -30) || startDate > addDays(today, 30)) throw AppError.badRequest('The start date must be within 30 days of today');
    const expiryDate = expiryFor(startDate, pkg.validityDays);
    if (expiryDate < today) throw AppError.badRequest('That start date would make the package already expired');

    const fin = await financialSummary(tx, pkg);
    const fullyPaid = fin.state === 'PAID' || fin.state === 'OVERPAID';
    if (!fullyPaid && (!input.reason || input.reason.trim().length < 3)) {
      throw AppError.badRequest(`The package is ${fin.state === 'UNPAID' ? 'unpaid' : 'partially paid'} (outstanding ${fin.outstanding}). A reason is required to activate it.`, [
        { path: 'reason', message: 'Required when the package is not fully paid' },
      ]);
    }

    await tx.package.update({
      where: { id },
      data: {
        status: PackageStatus.ACTIVE,
        startDate: isoToDate(startDate),
        expiryDate: isoToDate(expiryDate),
        activatedAt: new Date(),
        activatedByUserId: actor.userId,
        activationReason: input.reason ?? null,
      },
    });
    await appendEntry(tx, {
      packageId: id,
      entryType: LedgerEntryType.GRANT,
      unitsDelta: pkg.unitsTotal,
      reason: 'Package activated',
      idempotencyKey: `grant:${id}`,
      createdByUserId: actor.userId,
    });
    await recordAudit(
      {
        actor,
        action: AuditAction.PACKAGE_ACTIVATED,
        entityType: 'Package',
        entityId: id,
        reason: input.reason ?? null,
        metadata: { startDate, expiryDate, unitsGranted: pkg.unitsTotal, financialStateAtActivation: fin.state, outstandingAtActivation: fin.outstanding },
        meta,
      },
      tx,
    );
    return loadAdminDto(tx, id);
  });
}

/** Cancels a PENDING or ACTIVE package. Ledger, payments and attendance are untouched. */
export async function cancelPackage(actor: AuthContext, id: string, reason: string, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    const pkg = await lockPackage(tx, id);
    if (pkg.status !== PackageStatus.PENDING && pkg.status !== PackageStatus.ACTIVE) {
      throw new AppError(409, ErrorCode.PACKAGE_STATE, `A ${pkg.status.toLowerCase()} package cannot be cancelled`);
    }
    await tx.package.update({
      where: { id },
      data: { status: PackageStatus.CANCELLED, cancelledAt: new Date(), cancelledByUserId: actor.userId, cancelReason: reason, openEnrollmentId: null },
    });
    await recordAudit({ actor, action: AuditAction.PACKAGE_CANCELLED, entityType: 'Package', entityId: id, reason, metadata: { from: pkg.status }, meta }, tx);
    return loadAdminDto(tx, id);
  });
}

/**
 * Extends (or sets) the expiry with a mandatory reason, recording an immutable
 * PackageExpiryChange. Units and payments never change. An EXPIRED package whose new
 * expiry is today or later becomes ACTIVE again — unless the enrollment already has
 * another open package.
 */
export async function changeExpiry(
  actor: AuthContext,
  id: string,
  input: { days?: number | undefined; newExpiryDate?: string | undefined; reason: string },
  meta: RequestMeta,
) {
  return prisma.$transaction(async (tx) => {
    const pkg = await lockPackage(tx, id);
    if (pkg.status !== PackageStatus.ACTIVE && pkg.status !== PackageStatus.EXPIRED) {
      throw new AppError(409, ErrorCode.PACKAGE_STATE, `The expiry of a ${pkg.status.toLowerCase()} package cannot change`);
    }
    const previous = dateToIso(pkg.expiryDate!);
    const next = input.days !== undefined ? addDays(previous, input.days) : input.newExpiryDate!;
    const today = schoolToday();
    if (next === previous) throw AppError.badRequest('The new expiry date equals the current one');
    if (next < dateToIso(pkg.startDate!)) throw AppError.badRequest('The expiry date cannot be before the start date');
    if (next < today) throw AppError.badRequest('The new expiry date cannot be in the past');

    let reopened = false;
    if (pkg.status === PackageStatus.EXPIRED) {
      const otherOpen = await tx.package.findUnique({ where: { openEnrollmentId: pkg.enrollmentId } });
      if (otherOpen) throw new AppError(409, ErrorCode.OPEN_PACKAGE_EXISTS, 'The enrollment already has another open package; this expired package cannot be reopened');
      reopened = true;
    }
    await tx.package.update({
      where: { id },
      data: { expiryDate: isoToDate(next), ...(reopened ? { status: PackageStatus.ACTIVE, expiredAt: null, openEnrollmentId: pkg.enrollmentId } : {}) },
    });
    const change = await tx.packageExpiryChange.create({
      data: {
        packageId: id,
        previousExpiryDate: isoToDate(previous),
        newExpiryDate: isoToDate(next),
        changeType: input.days !== undefined ? ExpiryChangeType.EXTEND_DAYS : ExpiryChangeType.SET_DATE,
        daysExtended: input.days ?? null,
        reason: input.reason,
        changedByUserId: actor.userId,
      },
    });
    await recordAudit(
      { actor, action: AuditAction.PACKAGE_EXPIRY_CHANGED, entityType: 'Package', entityId: id, reason: input.reason, metadata: { changeId: change.id, previous, next, reopened }, meta },
      tx,
    );
    return loadAdminDto(tx, id);
  });
}

/** Manual ± unit adjustment with a mandatory reason (append-only ADJUSTMENT entry). */
export async function adjustUnits(actor: AuthContext, id: string, input: { unitsDelta: number; reason: string }, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    const pkg = await lockPackage(tx, id);
    if (pkg.status !== PackageStatus.ACTIVE) throw new AppError(409, ErrorCode.PACKAGE_STATE, 'Units can only be adjusted on an active package');
    const entry = await appendEntry(tx, {
      packageId: id,
      entryType: LedgerEntryType.ADJUSTMENT,
      unitsDelta: input.unitsDelta,
      reason: input.reason,
      idempotencyKey: `adjustment:${randomUUID()}`,
      createdByUserId: actor.userId,
    });
    const completed = await completeIfExhausted(tx, id, actor.userId);
    await recordAudit(
      { actor, action: AuditAction.PACKAGE_UNITS_ADJUSTED, entityType: 'Package', entityId: id, reason: input.reason, metadata: { entryId: entry.id, unitsDelta: input.unitsDelta, completed }, meta },
      tx,
    );
    return loadAdminDto(tx, id);
  });
}

/** Background job: ACTIVE packages past their (inclusive) expiry date become EXPIRED. Idempotent. */
export async function expirePackages(now = new Date()) {
  const today = schoolToday();
  const due = await prisma.package.findMany({ where: { status: PackageStatus.ACTIVE, expiryDate: { lt: isoToDate(today) } }, select: { id: true } });
  let expired = 0;
  for (const { id } of due) {
    await prisma.$transaction(async (tx) => {
      const pkg = await lockPackage(tx, id);
      if (pkg.status !== PackageStatus.ACTIVE || !pkg.expiryDate || dateToIso(pkg.expiryDate) >= today) return;
      await tx.package.update({ where: { id }, data: { status: PackageStatus.EXPIRED, expiredAt: now, openEnrollmentId: null } });
      await recordAudit({ action: AuditAction.PACKAGE_EXPIRED, entityType: 'Package', entityId: id, metadata: { expiryDate: dateToIso(pkg.expiryDate), source: 'scheduler' } }, tx);
      expired++;
    });
  }
  return expired;
}
