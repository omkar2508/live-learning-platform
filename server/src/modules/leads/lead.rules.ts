import { LeadStatus } from '@prisma/client';
import { env } from '../../config/env.js';
import { addDays, startOfDayUtc, todayInZone } from '../../utils/time.js';

/**
 * Lifecycle: NEW → CONTACTED → DEMO_BOOKED → DEMO_DONE → CONVERTED, plus CLOSED.
 *
 * Manual transitions (PATCH /leads/:id/status). DEMO_BOOKED, DEMO_DONE and CONVERTED are
 * reached only through their workflows (booking, evaluation, conversion) so a lead can
 * never claim a demo or conversion that did not happen.
 */
export const MANUAL_TRANSITIONS: Record<LeadStatus, LeadStatus[]> = {
  [LeadStatus.NEW]: [LeadStatus.CONTACTED, LeadStatus.CLOSED],
  [LeadStatus.CONTACTED]: [LeadStatus.CLOSED],
  [LeadStatus.DEMO_BOOKED]: [LeadStatus.CONTACTED, LeadStatus.CLOSED],
  [LeadStatus.DEMO_DONE]: [LeadStatus.CONTACTED, LeadStatus.CLOSED],
  // A closed lead can be reopened without creating a new lead or identity.
  [LeadStatus.CLOSED]: [LeadStatus.CONTACTED],
  [LeadStatus.CONVERTED]: [],
};

/** Statuses from which a lead may be booked into a demo (re-demo after DEMO_DONE is allowed). */
export const BOOKABLE_STATUSES: LeadStatus[] = [LeadStatus.NEW, LeadStatus.CONTACTED, LeadStatus.DEMO_DONE];

/** Leads that still need follow-ups. */
export const OPEN_STATUSES: LeadStatus[] = [LeadStatus.NEW, LeadStatus.CONTACTED, LeadStatus.DEMO_BOOKED, LeadStatus.DEMO_DONE];

export type FollowUpState = 'overdue' | 'today' | 'upcoming' | null;

/** Day boundaries for follow-up buckets, evaluated in the school time zone. */
export function followUpBoundaries(now = new Date()) {
  const today = todayInZone(env.SCHOOL_TIMEZONE, now);
  return {
    todayStart: startOfDayUtc(today, env.SCHOOL_TIMEZONE),
    tomorrowStart: startOfDayUtc(addDays(today, 1), env.SCHOOL_TIMEZONE),
  };
}

export function followUpState(status: LeadStatus, nextFollowUpAt: Date | null, now = new Date()): FollowUpState {
  if (!nextFollowUpAt || !OPEN_STATUSES.includes(status)) return null;
  const { todayStart, tomorrowStart } = followUpBoundaries(now);
  if (nextFollowUpAt < todayStart) return 'overdue';
  if (nextFollowUpAt < tomorrowStart) return 'today';
  return 'upcoming';
}

export function leadCode(id: string) {
  return `LEAD-${id.slice(0, 8).toUpperCase()}`;
}
