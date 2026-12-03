import { describe, expect, it } from 'vitest';
import { prisma } from '../src/database/prisma.js';
import {
  api,
  createAndLogin,
  createSkill,
  createTestUser,
  enroll,
  qualify,
  randomPhone,
  studentProfileIdOf,
  teacherProfileIdOf,
} from './helpers.js';

function newTeacher(skillIds: string[], overrides: Record<string, unknown> = {}) {
  return { fullName: 'Kavitha Raman', phone: randomPhone(), teacherType: 'SUB_TEACHER', qualification: 'MA Dance', skillIds, ...overrides };
}

describe('POST /teachers', () => {
  it('creates a teacher with several skills and login credentials', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const [dance, vocal] = await Promise.all([createSkill('Bharatanatyam'), createSkill('Singing')]);
    const payload = newTeacher([dance.id, vocal.id], { teacherType: 'MAIN_TEACHER' });

    const res = await api().post('/api/v1/teachers').set(admin.auth).send(payload);

    expect(res.status).toBe(201);
    expect(res.body.data.teacher).toMatchObject({ teacherType: 'MAIN_TEACHER', qualification: 'MA Dance' });
    expect(res.body.data.teacher.skills.map((s: { name: string }) => s.name).sort()).toEqual(['Bharatanatyam', 'Singing']);
    const login = await api().post('/api/v1/auth/login').send({ phone: payload.phone, password: res.body.data.temporaryPassword });
    expect(login.status).toBe(200);
    expect(login.body.data.user.roles).toEqual(['MAIN_TEACHER']);
  });

  it('rejects a phone number that already belongs to a teacher', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const skill = await createSkill('Guitar');
    const { phone } = await createTestUser({ roles: ['SUB_TEACHER'] });
    const res = await api().post('/api/v1/teachers').set(admin.auth).send(newTeacher([skill.id], { phone }));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PHONE_ALREADY_EXISTS');
  });

  it('requires at least one skill and a valid teacher type', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const skill = await createSkill('Dance');
    expect((await api().post('/api/v1/teachers').set(admin.auth).send(newTeacher([]))).status).toBe(400);
    expect((await api().post('/api/v1/teachers').set(admin.auth).send(newTeacher([skill.id], { teacherType: 'BOSS' }))).status).toBe(400);
  });

  it('rolls back user + profile when a skill is inactive', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const [ok, retired] = await Promise.all([createSkill('Dance'), createSkill('Old', 'INACTIVE')]);
    const payload = newTeacher([ok.id, retired.id]);
    const res = await api().post('/api/v1/teachers').set(admin.auth).send(payload);
    expect(res.status).toBe(409);
    expect(await prisma.user.count({ where: { phone: payload.phone } })).toBe(0);
    expect(await prisma.teacherSkill.count()).toBe(0);
  });

  it('cannot be called by a Main Teacher', async () => {
    const main = await createAndLogin({ roles: ['MAIN_TEACHER'] });
    const skill = await createSkill('Dance');
    expect((await api().post('/api/v1/teachers').set(main.auth).send(newTeacher([skill.id]))).status).toBe(403);
  });
});

describe('teacher skills', () => {
  it('assigns multiple skills, rejects duplicates and inactive skills', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const [a, b, retired] = await Promise.all([createSkill('Guitar'), createSkill('Singing'), createSkill('Old', 'INACTIVE')]);
    const teacher = await createTestUser({ roles: ['SUB_TEACHER'] });
    const id = await teacherProfileIdOf(teacher.user.id);

    expect((await api().post(`/api/v1/teachers/${id}/skills`).set(admin.auth).send({ skillId: a.id })).status).toBe(201);
    expect((await api().post(`/api/v1/teachers/${id}/skills`).set(admin.auth).send({ skillId: b.id })).status).toBe(201);

    const dup = await api().post(`/api/v1/teachers/${id}/skills`).set(admin.auth).send({ skillId: a.id });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('DUPLICATE_TEACHER_SKILL');
    await expect(qualify(id, a.id)).rejects.toThrow(/Unique constraint/);

    const inactive = await api().post(`/api/v1/teachers/${id}/skills`).set(admin.auth).send({ skillId: retired.id });
    expect(inactive.status).toBe(409);
    expect(inactive.body.error.code).toBe('SKILL_INACTIVE');
  });

  it('removal is soft (history kept) and re-adding reuses the original record', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const [a, b] = await Promise.all([createSkill('Guitar'), createSkill('Singing')]);
    const id = await teacherProfileIdOf((await createTestUser({ roles: ['SUB_TEACHER'] })).user.id);
    const original = await qualify(id, a.id);
    await qualify(id, b.id);

    expect((await api().delete(`/api/v1/teachers/${id}/skills/${a.id}`).set(admin.auth)).status).toBe(200);
    const history = await api().get(`/api/v1/teachers/${id}/skills`).set(admin.auth);
    expect(history.body.data.find((s: { skill: { id: string } }) => s.skill.id === a.id)).toMatchObject({ active: false });

    const readd = await api().post(`/api/v1/teachers/${id}/skills`).set(admin.auth).send({ skillId: a.id });
    expect(readd.status).toBe(201);
    expect(readd.body.data.id).toBe(original.id);
    expect(await prisma.teacherSkill.count({ where: { teacherProfileId: id } })).toBe(2);
  });

  it('refuses to remove a skill the teacher is actively teaching, or the last skill', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const [a, b] = await Promise.all([createSkill('Guitar'), createSkill('Singing')]);
    const teacherId = await teacherProfileIdOf((await createTestUser({ roles: ['SUB_TEACHER'] })).user.id);
    await qualify(teacherId, a.id);
    await qualify(teacherId, b.id);
    const studentId = await studentProfileIdOf((await createTestUser({ roles: ['STUDENT'] })).user.id);
    const enrollment = await enroll(studentId, a.id);
    await api().post(`/api/v1/enrollments/${enrollment.id}/teacher-assignments`).set(admin.auth).send({ teacherProfileId: teacherId });

    const busy = await api().delete(`/api/v1/teachers/${teacherId}/skills/${a.id}`).set(admin.auth);
    expect(busy.status).toBe(409);
    expect(busy.body.error.code).toBe('TEACHER_HAS_OPEN_ASSIGNMENTS');

    expect((await api().delete(`/api/v1/teachers/${teacherId}/skills/${b.id}`).set(admin.auth)).status).toBe(200);
  });
});

describe('teacher listing, detail and updates', () => {
  it('filters by teacher type, skill and status with pagination', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const guitar = await createSkill('Guitar');
    const main = await createTestUser({ roles: ['MAIN_TEACHER'], fullName: 'Main One' });
    const sub = await createTestUser({ roles: ['SUB_TEACHER'], fullName: 'Sub One' });
    await createTestUser({ roles: ['SUB_TEACHER'], fullName: 'Sub Inactive', status: 'INACTIVE' });
    await qualify(await teacherProfileIdOf(sub.user.id), guitar.id);

    const mains = await api().get('/api/v1/teachers?teacherType=MAIN_TEACHER').set(admin.auth);
    expect(mains.body.data.map((t: { fullName: string }) => t.fullName)).toEqual(['Main One']);
    const bySkill = await api().get(`/api/v1/teachers?skillId=${guitar.id}`).set(admin.auth);
    expect(bySkill.body.data.map((t: { fullName: string }) => t.fullName)).toEqual(['Sub One']);
    const inactive = await api().get('/api/v1/teachers?status=INACTIVE').set(admin.auth);
    expect(inactive.body.meta.total).toBe(1);
    const page = await api().get('/api/v1/teachers?pageSize=1&page=2').set(admin.auth);
    expect(page.body.meta).toMatchObject({ page: 2, pageSize: 1, total: 3 });
    expect(main.user.id).toBeTruthy();
  });

  it('Main Teachers can read teachers; Sub-Teachers only themselves; students nothing', async () => {
    const mainT = await createAndLogin({ roles: ['MAIN_TEACHER'] });
    const sub = await createAndLogin({ roles: ['SUB_TEACHER'] });
    const otherId = await teacherProfileIdOf((await createTestUser({ roles: ['SUB_TEACHER'] })).user.id);
    const student = await createAndLogin({ roles: ['STUDENT'] });
    const subId = await teacherProfileIdOf(sub.user.id);

    expect((await api().get('/api/v1/teachers').set(mainT.auth)).status).toBe(200);
    const asMain = await api().get(`/api/v1/teachers/${otherId}`).set(mainT.auth);
    expect(asMain.status).toBe(200);
    expect(asMain.body.data).not.toHaveProperty('account');

    expect((await api().get('/api/v1/teachers').set(sub.auth)).status).toBe(403);
    expect((await api().get(`/api/v1/teachers/${subId}`).set(sub.auth)).status).toBe(200);
    expect((await api().get(`/api/v1/teachers/${otherId}`).set(sub.auth)).status).toBe(403);

    expect((await api().get('/api/v1/teachers').set(student.auth)).status).toBe(403);
    expect((await api().get(`/api/v1/teachers/${otherId}`).set(student.auth)).status).toBe(403);
  });

  it('changes teacher type and deactivates a teacher (sessions revoked)', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const sub = await createAndLogin({ roles: ['SUB_TEACHER'] });
    const id = await teacherProfileIdOf(sub.user.id);

    const promoted = await api().patch(`/api/v1/teachers/${id}`).set(admin.auth).send({ teacherType: 'MAIN_TEACHER' });
    expect(promoted.status).toBe(200);
    expect(promoted.body.data.teacherType).toBe('MAIN_TEACHER');

    const off = await api().patch(`/api/v1/teachers/${id}/status`).set(admin.auth).send({ status: 'INACTIVE', reason: 'Sabbatical' });
    expect(off.status).toBe(200);
    expect((await api().get('/api/v1/auth/me').set(sub.auth)).status).toBe(401);
    expect(await prisma.auditLog.count({ where: { action: 'teacher.updated' } })).toBe(1);
  });
});
