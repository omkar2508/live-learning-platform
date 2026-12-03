import { AttendanceStatus } from '@prisma/client';
import type { AttendancePolicy } from '../settings/settings.service.js';

export type CancellationTiming = 'ON_TIME' | 'LATE';

/**
 * Policy outcome for one attendance record (before any Admin override):
 *  - ATTENDED          → full session units
 *  - TEACHER_CANCELLED → 0 (never charged)
 *  - NO_SHOW           → full units if policy.chargeNoShow
 *  - STUDENT_CANCELLED → ON_TIME when notified ≥ cancellationNoticeHours before the start
 *                        (no notification time = LATE), charged per the matching flag.
 */
export function policyOutcome(
  status: AttendanceStatus,
  notifiedAt: Date | null,
  sessionStart: Date,
  policy: AttendancePolicy,
): { charges: boolean; timing: CancellationTiming | null } {
  switch (status) {
    case AttendanceStatus.ATTENDED:
      return { charges: true, timing: null };
    case AttendanceStatus.NO_SHOW:
      return { charges: policy.chargeNoShow, timing: null };
    case AttendanceStatus.STUDENT_CANCELLED: {
      const deadline = sessionStart.getTime() - policy.cancellationNoticeHours * 3_600_000;
      const timing: CancellationTiming = notifiedAt && notifiedAt.getTime() <= deadline ? 'ON_TIME' : 'LATE';
      return { charges: timing === 'ON_TIME' ? policy.chargeOnTimeCancellation : policy.chargeLateCancellation, timing };
    }
    case AttendanceStatus.TEACHER_CANCELLED:
    case AttendanceStatus.UNMARKED:
      return { charges: false, timing: null };
  }
}

/** Statuses a teacher may only record once the class has started. */
export const REQUIRES_STARTED: AttendanceStatus[] = [AttendanceStatus.ATTENDED, AttendanceStatus.NO_SHOW];
