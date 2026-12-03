import { Role } from './roles.js';

/**
 * Coarse-grained permissions checked at the route level. Relationship rules
 * ("which records may this actor see, and which fields?") live in policies.ts and are
 * applied by services. Future modules add their permissions here.
 */
export const Permission = {
  USERS_READ: 'users:read',
  USERS_CREATE: 'users:create',
  USERS_UPDATE: 'users:update',
  USERS_UPDATE_STATUS: 'users:update-status',
  USERS_RESET_PASSWORD: 'users:reset-password',
  USERS_ASSIGN_ROLES: 'users:assign-roles',
  PROFILE_READ_OWN: 'profile:read-own',
  PROFILE_UPDATE_OWN: 'profile:update-own',

  // Module 2 — students, skills, enrollments
  /** Read student records; scope is narrowed by studentPolicy (Sub-Teacher: assigned only). */
  STUDENTS_READ: 'students:read',
  STUDENTS_MANAGE: 'students:manage',
  STUDENT_DOCUMENTS_READ: 'student-documents:read',
  STUDENT_DOCUMENTS_MANAGE: 'student-documents:manage',
  SKILLS_MANAGE: 'skills:manage',
  ENROLLMENTS_MANAGE: 'enrollments:manage',

  // Module 3 — teachers and assignments
  TEACHERS_READ: 'teachers:read',
  TEACHERS_MANAGE: 'teachers:manage',
  /** Read assignment information; scope is narrowed by policy for Sub-Teachers. */
  ASSIGNMENTS_READ: 'assignments:read',
  ASSIGNMENTS_MANAGE: 'assignments:manage',
  ASSIGNMENTS_RECOMMEND: 'assignments:recommend',

  // Module 4 — leads and demos
  LEADS_MANAGE: 'leads:manage',
  /** Read demo slots; Main Teachers are scoped to the slots they conduct. */
  DEMOS_READ: 'demos:read',
  DEMOS_MANAGE: 'demos:manage',
  DEMOS_EVALUATE: 'demos:evaluate',

  // Module 5 — batches and sessions (reads are relationship-scoped by policy)
  BATCHES_READ: 'batches:read',
  BATCHES_MANAGE: 'batches:manage',
  SESSIONS_READ: 'sessions:read',
  SESSIONS_MANAGE: 'sessions:manage',

  // Module 6 — packages & finance (Admin only; students see their own entitlement via policy)
  PACKAGES_MANAGE: 'packages:manage',
  FINANCE_MANAGE: 'finance:manage',
  SETTINGS_MANAGE: 'settings:manage',

  // Module 7 — attendance (reads relationship-scoped; drafting limited to the session's actual teacher)
  ATTENDANCE_READ: 'attendance:read',
  ATTENDANCE_DRAFT: 'attendance:draft',
  ATTENDANCE_FINALIZE: 'attendance:finalize',
  ATTENDANCE_CORRECT: 'attendance:correct',
} as const;

export type Permission = (typeof Permission)[keyof typeof Permission];

const OWN_PROFILE: Permission[] = [Permission.PROFILE_READ_OWN, Permission.PROFILE_UPDATE_OWN];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  // Admin evaluates nothing itself (Main Teachers conduct demos) and does not "recommend".
  [Role.ADMIN]: Object.values(Permission).filter(
    (p) => p !== Permission.ASSIGNMENTS_RECOMMEND && p !== Permission.DEMOS_EVALUATE,
  ),
  // Academic oversight: reads students (incl. ID documents), teachers, assignments, batches and
  // sessions; conducts and evaluates demos; recommends but never executes changes.
  [Role.MAIN_TEACHER]: [
    Permission.USERS_READ,
    Permission.STUDENTS_READ,
    Permission.STUDENT_DOCUMENTS_READ,
    Permission.TEACHERS_READ,
    Permission.ASSIGNMENTS_READ,
    Permission.ASSIGNMENTS_RECOMMEND,
    Permission.DEMOS_READ,
    Permission.DEMOS_EVALUATE,
    Permission.BATCHES_READ,
    Permission.SESSIONS_READ,
    Permission.ATTENDANCE_READ,
    Permission.ATTENDANCE_DRAFT,
    ...OWN_PROFILE,
  ],
  // Relationship-scoped: assigned students, own batches, own (incl. substitute) sessions.
  [Role.SUB_TEACHER]: [
    Permission.STUDENTS_READ,
    Permission.ASSIGNMENTS_READ,
    Permission.BATCHES_READ,
    Permission.SESSIONS_READ,
    Permission.ATTENDANCE_READ,
    Permission.ATTENDANCE_DRAFT,
    ...OWN_PROFILE,
  ],
  // Own batches and sessions only.
  [Role.STUDENT]: [Permission.BATCHES_READ, Permission.SESSIONS_READ, Permission.ATTENDANCE_READ, ...OWN_PROFILE],
};

export function permissionsFor(roles: readonly Role[]): Set<Permission> {
  return new Set(roles.flatMap((role) => ROLE_PERMISSIONS[role]));
}

export function hasPermissions(roles: readonly Role[], required: readonly Permission[]): boolean {
  const granted = permissionsFor(roles);
  return required.every((p) => granted.has(p));
}
