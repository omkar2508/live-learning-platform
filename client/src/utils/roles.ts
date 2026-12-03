import type { Role, User } from '@/types/user';

export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: 'Administrator',
  MAIN_TEACHER: 'Main Teacher',
  SUB_TEACHER: 'Sub-Teacher',
  STUDENT: 'Student',
};

/** Landing route for a user's highest-privilege role. */
export function homePathFor(user: Pick<User, 'primaryRole'>): string {
  switch (user.primaryRole) {
    case 'ADMIN':
      return '/admin';
    case 'MAIN_TEACHER':
    case 'SUB_TEACHER':
      return '/teacher';
    case 'STUDENT':
      return '/student';
    default:
      return '/forbidden';
  }
}

export function hasAnyRole(user: Pick<User, 'roles'> | null | undefined, roles: readonly Role[]): boolean {
  return !!user && roles.some((r) => user.roles.includes(r));
}
