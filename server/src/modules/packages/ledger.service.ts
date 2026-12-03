import { LedgerEntryType, PackageStatus, Prisma } from '@prisma/client';
import { AuditAction, recordAudit } from '../../common/audit/audit.service.js';
import { AppError, ErrorCode } from '../../common/errors.js';
import { prisma, type TransactionClient } from '../../database/prisma.js';

type Db = TransactionClient | typeof prisma;

/**
 * The unit ledger is the single source of truth for package units:
 * remaining = SUM(units_delta). Rows are append-only (DB triggers reject UPDATE/DELETE),
 * every write happens with the package row locked, and every entry carries a unique
 * idempotency key so retries can never double-count.
 */

/** Locks package rows in a stable order (prevents deadlocks between concurrent finalizations). */
export async function lockPackages(tx: TransactionClient, packageIds: string[]) {
  for (const id of [...new Set(packageIds)].sort()) {
    await tx.$queryRaw`SELECT id FROM packages WHERE id = ${id}::uuid FOR UPDATE`;
  }
}

export async function balanceOf(db: Db, packageId: string): Promise<number> {
  const agg = await db.unitLedgerEntry.aggregate({ where: { packageId }, _sum: { unitsDelta: true } });
  return agg._sum.unitsDelta ?? 0;
}

/** Remaining and consumed units per package, from the ledger. */
export async function balances(db: Db, packageIds: string[]) {
  const result = new Map<string, { remaining: number; consumed: number; granted: number }>();
  if (packageIds.length === 0) return result;
  const rows = await db.unitLedgerEntry.groupBy({
    by: ['packageId', 'entryType'],
    where: { packageId: { in: packageIds } },
    _sum: { unitsDelta: true },
    orderBy: { packageId: 'asc' },
  });
  for (const id of packageIds) result.set(id, { remaining: 0, consumed: 0, granted: 0 });
  for (const r of rows) {
    const entry = result.get(r.packageId)!;
    const units = r._sum?.unitsDelta ?? 0;
    entry.remaining += units;
    if (r.entryType === LedgerEntryType.GRANT) entry.granted += units;
    if (r.entryType === LedgerEntryType.CONSUMPTION) entry.consumed -= units;
    if (r.entryType === LedgerEntryType.REVERSAL) entry.consumed -= units;
  }
  return result;
}

export interface LedgerWrite {
  packageId: string;
  entryType: LedgerEntryType;
  unitsDelta: number;
  reason: string;
  idempotencyKey: string;
  createdByUserId: string | null;
  attendanceId?: string | null;
  referenceEntryId?: string | null;
  correctionId?: string | null;
}

/**
 * Appends one ledger entry. The caller MUST hold the package lock (lockPackages). Rejects a
 * write that would make the balance negative; the DB trigger is the final backstop and the
 * unique idempotency key rejects duplicates (surfaced as 409).
 */
export async function appendEntry(tx: TransactionClient, write: LedgerWrite) {
  const balance = await balanceOf(tx, write.packageId);
  if (balance + write.unitsDelta < 0) {
    throw new AppError(409, ErrorCode.INSUFFICIENT_UNITS, `Only ${balance} unit(s) remain; ${-write.unitsDelta} required`, {
      packageId: write.packageId,
      remaining: balance,
      required: -write.unitsDelta,
    });
  }
  try {
    return await tx.unitLedgerEntry.create({
      data: {
        packageId: write.packageId,
        entryType: write.entryType,
        unitsDelta: write.unitsDelta,
        reason: write.reason,
        idempotencyKey: write.idempotencyKey,
        createdByUserId: write.createdByUserId,
        attendanceId: write.attendanceId ?? null,
        referenceEntryId: write.referenceEntryId ?? null,
        correctionId: write.correctionId ?? null,
      },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw AppError.conflict('This ledger operation has already been recorded', ErrorCode.CONFLICT);
    }
    throw err;
  }
}

/**
 * After a consumption: if an ACTIVE package has no units left it becomes COMPLETED in the
 * same transaction as the ledger entry that exhausted it.
 */
export async function completeIfExhausted(tx: TransactionClient, packageId: string, actorUserId: string | null) {
  const pkg = await tx.package.findUniqueOrThrow({ where: { id: packageId } });
  if (pkg.status !== PackageStatus.ACTIVE) return false;
  if ((await balanceOf(tx, packageId)) > 0) return false;
  await tx.package.update({ where: { id: packageId }, data: { status: PackageStatus.COMPLETED, completedAt: new Date(), openEnrollmentId: null } });
  await recordAudit({ actor: actorUserId ? { userId: actorUserId, roles: [] } : null, action: AuditAction.PACKAGE_COMPLETED, entityType: 'Package', entityId: packageId }, tx);
  return true;
}
