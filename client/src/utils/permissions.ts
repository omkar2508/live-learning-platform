import type { Role, User } from '@/types/user';

/**
 * Mirror of the server's role→permission map (server/src/common/rbac/permissions.ts).
 * Used only to decide what UI to show; the API enforces every rule independently.
 */
export type Permission =
  | 'students:read'
  | 'students:manage'
  | 'student-documents:read'
  | 'student-documents:manage'
  | 'skills:manage'
  | 'enrollments:manage'
  | 'teachers:read'
  | 'teachers:manage'
  | 'assignments:read'
  | 'assignments:manage'
  | 'assignments:recommend'
  | 'users:reset-password'
  | 'leads:manage'
  | 'demos:read'
  | 'demos:manage'
  | 'demos:evaluate'
  | 'batches:read'
  | 'batches:manage'
  | 'sessions:read'
  | 'sessions:manage'
  | 'packages:manage'
  | 'finance:manage'
  | 'settings:manage'
  | 'attendance:read'
  | 'attendance:draft'
  | 'attendance:finalize'
  | 'attendance:correct';

const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  ADMIN: [
    'students:read',
    'students:manage',
    'student-documents:read',
    'student-documents:manage',
    'skills:manage',
    'enrollments:manage',
    'teachers:read',
    'teachers:manage',
    'assignments:read',
    'assignments:manage',
    'users:reset-password',
    'leads:manage',
    'demos:read',
    'demos:manage',
    'batches:read',
    'batches:manage',
    'sessions:read',
    'sessions:manage',
    'packages:manage',
    'finance:manage',
    'settings:manage',
    'attendance:read',
    'attendance:draft',
    'attendance:finalize',
    'attendance:correct',
  ],
  MAIN_TEACHER: [
    'students:read',
    'student-documents:read',
    'teachers:read',
    'assignments:read',
    'assignments:recommend',
    'demos:read',
    'demos:evaluate',
    'batches:read',
    'sessions:read',
    'attendance:read',
    'attendance:draft',
  ],
  SUB_TEACHER: ['students:read', 'assignments:read', 'batches:read', 'sessions:read', 'attendance:read', 'attendance:draft'],
  STUDENT: ['batches:read', 'sessions:read', 'attendance:read'],
};

export function can(user: Pick<User, 'roles'> | null | undefined, permission: Permission): boolean {
  return !!user && user.roles.some((r) => ROLE_PERMISSIONS[r].includes(permission));
}
