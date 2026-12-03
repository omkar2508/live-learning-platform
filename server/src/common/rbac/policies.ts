import type { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma.js';
import type { AuthContext } from '../types.js';
import { Role, deriveRoles, hasAnyRole, type ProfileFlags } from './roles.js';

/**
 * Relationship-based access rules. Services call these after the route-level
 * permission check so that, e.g., a Main Teacher can read students and teachers
 * but never administrator accounts, and a Sub-Teacher sees only assigned students.
 */
export const userPolicy = {
  canView(actor: AuthContext, target: { id: string } & ProfileFlags): boolean {
    if (actor.userId === target.id) return true;
    if (hasAnyRole(actor.roles, Role.ADMIN)) return true;
    if (hasAnyRole(actor.roles, Role.MAIN_TEACHER)) {
      const targetRoles = deriveRoles(target);
      return (
        !targetRoles.includes(Role.ADMIN) &&
        hasAnyRole(targetRoles, Role.STUDENT, Role.MAIN_TEACHER, Role.SUB_TEACHER)
      );
    }
    return false;
  },

  /** Prisma filter restricting user listings to what the actor may see. */
  listScope(actor: AuthContext): Prisma.UserWhereInput {
    if (hasAnyRole(actor.roles, Role.ADMIN)) return {};
    if (hasAnyRole(actor.roles, Role.MAIN_TEACHER)) {
      return {
        adminProfile: { is: null },
        OR: [{ studentProfile: { isNot: null } }, { teacherProfile: { isNot: null } }],
      };
    }
    // Defensive default: no rows. Route permissions should already prevent this.
    return { id: { in: [] } };
  },
};

/**
 * How much of a student record an actor may see (field-level projection):
 *  - full:     Admin — everything, including account administration and ID documents.
 *  - staff:    Main Teacher — everything academic, location and ID documents; no account admin data.
 *  - assigned: Sub-Teacher with an open assignment — name, phone, DOB, photo, emergency contact,
 *              assigned enrollments. No email, location, guardians or ID documents.
 *  - self:     The student — own data except ID documents and administrative data.
 */
export type StudentView = 'full' | 'staff' | 'assigned' | 'self';

/** Open (current) assignment of this teacher on any of the student's enrollments. */
export function openAssignmentFilter(teacherProfileId: string): Prisma.EnrollmentWhereInput {
  return { teacherAssignments: { some: { teacherProfileId, endAt: null } } };
}

export const studentPolicy = {
  async view(actor: AuthContext, student: { id: string; userId: string }): Promise<StudentView | null> {
    if (hasAnyRole(actor.roles, Role.ADMIN)) return 'full';
    if (hasAnyRole(actor.roles, Role.MAIN_TEACHER)) return 'staff';
    if (actor.userId === student.userId) return 'self';
    if (hasAnyRole(actor.roles, Role.SUB_TEACHER) && actor.teacherProfileId) {
      const assigned = await prisma.enrollment.count({
        where: { studentProfileId: student.id, ...openAssignmentFilter(actor.teacherProfileId) },
      });
      if (assigned > 0) return 'assigned';
    }
    return null;
  },

  /** View used for rows of a listing (listing scope already restricts which rows appear). */
  listView(actor: AuthContext): StudentView {
    if (hasAnyRole(actor.roles, Role.ADMIN)) return 'full';
    if (hasAnyRole(actor.roles, Role.MAIN_TEACHER)) return 'staff';
    return 'assigned';
  },

  listScope(actor: AuthContext): Prisma.StudentProfileWhereInput {
    if (hasAnyRole(actor.roles, Role.ADMIN, Role.MAIN_TEACHER)) return {};
    if (hasAnyRole(actor.roles, Role.SUB_TEACHER) && actor.teacherProfileId) {
      return { enrollments: { some: openAssignmentFilter(actor.teacherProfileId) } };
    }
    return { id: { in: [] } };
  },

  canSeeDocuments(view: StudentView | null) {
    return view === 'full' || view === 'staff';
  },
  canSeeGuardians(view: StudentView | null) {
    return view === 'full' || view === 'staff' || view === 'self';
  },
};

export const teacherPolicy = {
  /** Admin and Main Teacher see every teacher; a teacher can always see their own profile. */
  canView(actor: AuthContext, teacherProfileId: string): boolean {
    if (hasAnyRole(actor.roles, Role.ADMIN, Role.MAIN_TEACHER)) return true;
    return actor.teacherProfileId === teacherProfileId;
  },
};

export const enrollmentPolicy = {
  /**
   * Access to one enrollment and its assignments. Sub-Teachers need an open assignment on
   * *this* enrollment (not merely on another skill of the same student).
   */
  async view(
    actor: AuthContext,
    enrollment: { id: string; studentProfile: { id: string; userId: string } },
  ): Promise<StudentView | null> {
    const view = await studentPolicy.view(actor, enrollment.studentProfile);
    if (view !== 'assigned') return view;
    const open = await prisma.teacherAssignment.count({
      where: { enrollmentId: enrollment.id, teacherProfileId: actor.teacherProfileId!, endAt: null },
    });
    return open > 0 ? 'assigned' : null;
  },
};

// ---------------------------------------------------------------------------
// Module 5 — batches and class sessions
// ---------------------------------------------------------------------------

/**
 * Batch visibility:
 *  - full:    Admin, Main Teacher
 *  - teacher: the batch's primary teacher or an active preferred substitute (member names only)
 *  - member:  a student with an open membership (batch info + schedule, no roster)
 */
export type BatchView = 'full' | 'teacher' | 'member';

export const batchPolicy = {
  async view(actor: AuthContext, batch: { id: string; primaryTeacherProfileId: string }): Promise<BatchView | null> {
    if (hasAnyRole(actor.roles, Role.ADMIN, Role.MAIN_TEACHER)) return 'full';
    if (actor.teacherProfileId) {
      if (batch.primaryTeacherProfileId === actor.teacherProfileId) return 'teacher';
      const sub = await prisma.batchSubstitute.count({
        where: { batchId: batch.id, teacherProfileId: actor.teacherProfileId, removedAt: null },
      });
      if (sub > 0) return 'teacher';
    }
    if (actor.studentProfileId) {
      const member = await prisma.batchMembership.count({
        where: { batchId: batch.id, endAt: null, enrollment: { studentProfileId: actor.studentProfileId } },
      });
      if (member > 0) return 'member';
    }
    return null;
  },

  listScope(actor: AuthContext): Prisma.BatchWhereInput {
    if (hasAnyRole(actor.roles, Role.ADMIN, Role.MAIN_TEACHER)) return {};
    const or: Prisma.BatchWhereInput[] = [];
    if (actor.teacherProfileId) {
      or.push({ primaryTeacherProfileId: actor.teacherProfileId });
      or.push({ substitutes: { some: { teacherProfileId: actor.teacherProfileId, removedAt: null } } });
    }
    if (actor.studentProfileId) {
      or.push({ memberships: { some: { endAt: null, enrollment: { studentProfileId: actor.studentProfileId } } } });
    }
    return or.length ? { OR: or } : { id: { in: [] } };
  },
};

/**
 * Session access:
 *  - full:       Admin, Main Teacher
 *  - teacher:    the batch's primary teacher
 *  - substitute: the session's actual teacher when not the primary — session-scoped only
 *                (roster names + skill; never IDs, location, finances or other records)
 *  - student:    a student on the session's roster
 */
export type SessionAccess = 'full' | 'teacher' | 'substitute' | 'student';

/** Memberships active at `at` (the regular-session roster rule). */
export function membershipActiveAt(at: Date): Prisma.BatchMembershipWhereInput {
  return { startAt: { lte: at }, OR: [{ endAt: null }, { endAt: { gt: at } }] };
}

export const sessionPolicy = {
  async access(
    actor: AuthContext,
    session: { id: string; batchId: string; sessionType: string; scheduledStartAt: Date; actualTeacherProfileId: string; batch: { primaryTeacherProfileId: string } },
  ): Promise<SessionAccess | null> {
    if (hasAnyRole(actor.roles, Role.ADMIN, Role.MAIN_TEACHER)) return 'full';
    if (actor.teacherProfileId) {
      if (session.batch.primaryTeacherProfileId === actor.teacherProfileId) return 'teacher';
      if (session.actualTeacherProfileId === actor.teacherProfileId) return 'substitute';
    }
    if (actor.studentProfileId) {
      const onRoster =
        session.sessionType === 'MAKE_UP'
          ? await prisma.sessionRosterEntry.count({ where: { classSessionId: session.id, enrollment: { studentProfileId: actor.studentProfileId } } })
          : await prisma.batchMembership.count({
              where: { batchId: session.batchId, enrollment: { studentProfileId: actor.studentProfileId }, ...membershipActiveAt(session.scheduledStartAt) },
            });
      if (onRoster > 0) return 'student';
    }
    return null;
  },

  /** Prisma filter for session listings. Students' clauses are built from their memberships. */
  async listScope(actor: AuthContext): Promise<Prisma.ClassSessionWhereInput> {
    if (hasAnyRole(actor.roles, Role.ADMIN, Role.MAIN_TEACHER)) return {};
    const or: Prisma.ClassSessionWhereInput[] = [];
    if (actor.teacherProfileId) {
      or.push({ batch: { primaryTeacherProfileId: actor.teacherProfileId } });
      or.push({ actualTeacherProfileId: actor.teacherProfileId });
    }
    if (actor.studentProfileId) {
      const memberships = await prisma.batchMembership.findMany({
        where: { enrollment: { studentProfileId: actor.studentProfileId } },
        select: { batchId: true, startAt: true, endAt: true },
      });
      for (const m of memberships) {
        or.push({
          batchId: m.batchId,
          sessionType: 'REGULAR',
          scheduledStartAt: { gte: m.startAt, ...(m.endAt ? { lt: m.endAt } : {}) },
        });
      }
      or.push({ sessionType: 'MAKE_UP', rosterEntries: { some: { enrollment: { studentProfileId: actor.studentProfileId } } } });
    }
    return or.length ? { OR: or } : { id: { in: [] } };
  },
};
