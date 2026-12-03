import { Role } from '@prisma/client';

export { Role };

/** Highest-privilege first; used to choose a user's primary role. */
export const ROLE_PRECEDENCE: readonly Role[] = [Role.ADMIN, Role.MAIN_TEACHER, Role.SUB_TEACHER, Role.STUDENT];

export interface ProfileFlags {
  adminProfile?: unknown;
  teacherProfile?: { isMainTeacher: boolean } | null;
  studentProfile?: unknown;
}

/**
 * Roles are derived from profiles, so a role can never drift out of sync with the
 * profile data that backs it. A Main Teacher is a TeacherProfile with isMainTeacher=true.
 */
export function deriveRoles(user: ProfileFlags): Role[] {
  const roles: Role[] = [];
  if (user.adminProfile) roles.push(Role.ADMIN);
  if (user.teacherProfile) roles.push(user.teacherProfile.isMainTeacher ? Role.MAIN_TEACHER : Role.SUB_TEACHER);
  if (user.studentProfile) roles.push(Role.STUDENT);
  return roles;
}

export function hasAnyRole(roles: readonly Role[], ...required: Role[]): boolean {
  return required.some((r) => roles.includes(r));
}
