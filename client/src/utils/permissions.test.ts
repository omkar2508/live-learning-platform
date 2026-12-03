import { describe, expect, it } from 'vitest';
import { can } from './permissions';

describe('client permission mirror', () => {
  it('only admins can manage students, teachers, skills and assignments', () => {
    for (const p of ['students:manage', 'teachers:manage', 'skills:manage', 'assignments:manage', 'enrollments:manage'] as const) {
      expect(can({ roles: ['ADMIN'] }, p)).toBe(true);
      expect(can({ roles: ['MAIN_TEACHER'] }, p)).toBe(false);
      expect(can({ roles: ['SUB_TEACHER'] }, p)).toBe(false);
      expect(can({ roles: ['STUDENT'] }, p)).toBe(false);
    }
  });

  it('Main Teacher reads documents and recommends; Sub-Teacher reads only students/assignments', () => {
    expect(can({ roles: ['MAIN_TEACHER'] }, 'student-documents:read')).toBe(true);
    expect(can({ roles: ['MAIN_TEACHER'] }, 'assignments:recommend')).toBe(true);
    expect(can({ roles: ['SUB_TEACHER'] }, 'student-documents:read')).toBe(false);
    expect(can({ roles: ['SUB_TEACHER'] }, 'students:read')).toBe(true);
    expect(can({ roles: ['SUB_TEACHER'] }, 'teachers:read')).toBe(false);
    expect(can({ roles: ['ADMIN'] }, 'assignments:recommend')).toBe(false);
  });

  it('students and anonymous users get nothing', () => {
    expect(can({ roles: ['STUDENT'] }, 'students:read')).toBe(false);
    expect(can(null, 'students:read')).toBe(false);
  });
});

describe('Module 6–7 permission mirror', () => {
  it('only Admin manages packages, finance and settings, and finalizes or corrects attendance', () => {
    for (const p of ['packages:manage', 'finance:manage', 'settings:manage', 'attendance:finalize', 'attendance:correct'] as const) {
      expect(can({ roles: ['ADMIN'] }, p)).toBe(true);
      for (const role of ['MAIN_TEACHER', 'SUB_TEACHER', 'STUDENT'] as const) expect(can({ roles: [role] }, p)).toBe(false);
    }
  });

  it('teachers draft attendance; students only read their own', () => {
    expect(can({ roles: ['MAIN_TEACHER'] }, 'attendance:draft')).toBe(true);
    expect(can({ roles: ['SUB_TEACHER'] }, 'attendance:draft')).toBe(true);
    expect(can({ roles: ['STUDENT'] }, 'attendance:draft')).toBe(false);
    expect(can({ roles: ['STUDENT'] }, 'attendance:read')).toBe(true);
  });
});
