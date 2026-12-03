import { PackageStatus } from '@prisma/client';
import { AppError, ErrorCode } from '../../common/errors.js';
import { env } from '../../config/env.js';
import { addDays, dateToIso, todayInZone } from '../../utils/time.js';

/**
 * Date convention: package dates are calendar dates in SCHOOL_TIMEZONE and the window is
 * INCLUSIVE on both ends. A 28-day package starting on 1 Dec is usable through 28 Dec.
 */
export function expiryFor(startDate: string, validityDays: number) {
  return addDays(startDate, validityDays - 1);
}

export const schoolToday = () => todayInZone(env.SCHOOL_TIMEZONE);

export interface PackagePolicySnapshot {
  unitsByDuration: Record<string, number>;
  defaultUnits: number;
  defaultValidityDays: number;
}

/** Units a session of this length consumes, per the package's own policy snapshot. 90 min → rejected. */
export function unitsForDuration(policy: PackagePolicySnapshot, durationMinutes: number): number {
  const units = policy.unitsByDuration[String(durationMinutes)];
  if (!units) {
    throw new AppError(422, ErrorCode.UNSUPPORTED_DURATION, `A ${durationMinutes}-minute session is not supported in V1 (only 60 or 120 minutes)`);
  }
  return units;
}

/** States that still occupy the enrollment's single "open package" slot. */
export const OPEN_STATUSES: PackageStatus[] = [PackageStatus.PENDING, PackageStatus.ACTIVE];

export interface UsabilityInput {
  status: PackageStatus;
  startDate: Date | null;
  expiryDate: Date | null;
}

/**
 * Why a package cannot be used for a session on `sessionDate` (school-local "YYYY-MM-DD"),
 * or null when it can. Expiry is checked directly against today — never only via the job.
 */
export function unusableReason(pkg: UsabilityInput, sessionDate: string, today = schoolToday()): string | null {
  if (pkg.status !== PackageStatus.ACTIVE) return `package is ${pkg.status.toLowerCase()}`;
  if (!pkg.startDate || !pkg.expiryDate) return 'package has no validity window';
  if (dateToIso(pkg.expiryDate) < today) return `package expired on ${dateToIso(pkg.expiryDate)}`;
  if (sessionDate < dateToIso(pkg.startDate)) return `session date is before the package start (${dateToIso(pkg.startDate)})`;
  if (sessionDate > dateToIso(pkg.expiryDate)) return `session date is after the package expiry (${dateToIso(pkg.expiryDate)})`;
  return null;
}

export function packageCode(id: string) {
  return `PKG-${id.slice(0, 8).toUpperCase()}`;
}
