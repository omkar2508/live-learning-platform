import { describe, expect, it } from 'vitest';
import { prisma } from '../src/database/prisma.js';
import {
  api,
  createAndLogin,
  createSkill,
  createTestUser,
  enroll,
  randomPhone,
  sampleGuardian,
  studentProfileIdOf,
} from './helpers.js';

function minorDob() {
  return `${new Date().getUTCFullYear() - 12}-03-10`;
}

function newStudent(overrides: Record<string, unknown> = {}) {
  return {
    fullName: 'Rahul Verma',
    phone: randomPhone(),
    dateOfBirth: '1999-07-21',
    city: 'Pune',
    state: 'Maharashtra',
    pinCode: '411001',
    emergencyContacts: [{ name: 'Sunita Verma', relationship: 'Mother', phone: randomPhone() }],
    ...overrides,
  };
}

describe('POST /students', () => {
  it('creates an adult student with several skill enrollments and a one-time temporary password', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const [dance, guitar] = await Promise.all([createSkill('Bharatanatyam'), createSkill('Guitar')]);
    const payload = newStudent({ skillIds: [dance.id, guitar.id] });

    const res = await api().post('/api/v1/students').set(admin.auth).send(payload);

    expect(res.status).toBe(201);
    const { student, temporaryPassword, linkedExistingUser } = res.body.data;
    expect(linkedExistingUser).toBe(false);
    expect(temporaryPassword).toMatch(/^.{14}$/);
    expect(student).toMatchObject({ fullName: 'Rahul Verma', isMinor: false, location: { city: 'Pune', pinCode: '411001' } });
    expect(student.enrollments.map((e: { skill: { name: string } }) => e.skill.name).sort()).toEqual(['Bharatanatyam', 'Guitar']);
    expect(student.guardians).toEqual([]);
    // One identity, one profile, one enrollment per skill, plus history rows.
    expect(await prisma.user.count({ where: { phone: payload.phone } })).toBe(1);
    expect(await prisma.enrollmentStatusChange.count()).toBe(2);

    const login = await api().post('/api/v1/auth/login').send({ phone: payload.phone, password: temporaryPassword });
    expect(login.status).toBe(200);
    expect(login.body.data.user.roles).toEqual(['STUDENT']);
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash/);
  });

  it('rejects a phone number that already belongs to a student', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const { phone } = await createTestUser({ roles: ['STUDENT'] });
    const res = await api().post('/api/v1/students').set(admin.auth).send(newStudent({ phone }));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PHONE_ALREADY_EXISTS');
  });

  it('links a student profile to an existing person only after explicit confirmation', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const { phone, user } = await createTestUser({ roles: ['SUB_TEACHER'] });

    const first = await api().post('/api/v1/students').set(admin.auth).send(newStudent({ phone }));
    expect(first.status).toBe(409);
    expect(first.body.error.code).toBe('EXISTING_USER_CONFIRMATION_REQUIRED');
    expect(first.body.error.details).toMatchObject({ userId: user.id, roles: ['SUB_TEACHER'] });

    const confirmed = await api().post('/api/v1/students').set(admin.auth).send(newStudent({ phone, existingUserId: user.id }));
    expect(confirmed.status).toBe(201);
    expect(confirmed.body.data.temporaryPassword).toBeNull(); // keeps their existing password
    expect(confirmed.body.data.linkedExistingUser).toBe(true);
    expect(await prisma.user.count({ where: { phone } })).toBe(1);
    const roles = (await api().get(`/api/v1/users/${user.id}`).set(admin.auth)).body.data.roles;
    expect(roles).toEqual(['SUB_TEACHER', 'STUDENT']);
  });

  it('requires a guardian for a minor and accepts one when provided', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const missing = await api().post('/api/v1/students').set(admin.auth).send(newStudent({ dateOfBirth: minorDob() }));
    expect(missing.status).toBe(400);

    const ok = await api()
      .post('/api/v1/students')
      .set(admin.auth)
      .send(newStudent({ dateOfBirth: minorDob(), guardians: [sampleGuardian()] }));
    expect(ok.status).toBe(201);
    expect(ok.body.data.student.isMinor).toBe(true);
    expect(ok.body.data.student.guardians).toHaveLength(1);
  });

  it('allows a valid adult student without guardians', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const res = await api().post('/api/v1/students').set(admin.auth).send(newStudent());
    expect(res.status).toBe(201);
  });

  it('rolls back the whole creation when one requested skill is inactive', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const [active, inactive] = await Promise.all([createSkill('Singing'), createSkill('Retired Skill', 'INACTIVE')]);
    const payload = newStudent({ skillIds: [active.id, inactive.id] });

    const res = await api().post('/api/v1/students').set(admin.auth).send(payload);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SKILL_INACTIVE');
    expect(await prisma.user.count({ where: { phone: payload.phone } })).toBe(0);
    expect(await prisma.studentProfile.count()).toBe(0);
    expect(await prisma.enrollment.count()).toBe(0);
  });

  it.each([
    ['missing emergency contact', { emergencyContacts: [] }],
    ['invalid PIN code', { pinCode: '12' }],
    ['future date of birth', { dateOfBirth: '2999-01-01' }],
    ['malformed phone', { phone: 'abc' }],
    ['duplicate skill ids', { skillIds: ['7d1b2f8e-1c1a-4c1e-9a55-1d6f0c9b0a11', '7d1b2f8e-1c1a-4c1e-9a55-1d6f0c9b0a11'] }],
  ])('rejects invalid input: %s', async (_label, overrides) => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const res = await api().post('/api/v1/students').set(admin.auth).send(newStudent(overrides));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('GET /students (listing)', () => {
  it('paginates and filters by search, status and enrolled skill', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const guitar = await createSkill('Guitar');
    const a = await createTestUser({ roles: ['STUDENT'], fullName: 'Anjali Guitarist' });
    await createTestUser({ roles: ['STUDENT'], fullName: 'Bhavna Dancer' });
    await createTestUser({ roles: ['STUDENT'], fullName: 'Chetan Paused', status: 'INACTIVE' });
    await enroll(await studentProfileIdOf(a.user.id), guitar.id);

    const all = await api().get('/api/v1/students?pageSize=2').set(admin.auth);
    expect(all.status).toBe(200);
    expect(all.body.meta).toMatchObject({ total: 3, pageSize: 2, totalPages: 2 });
    expect(all.body.data).toHaveLength(2);

    const bySkill = await api().get(`/api/v1/students?skillId=${guitar.id}`).set(admin.auth);
    expect(bySkill.body.data.map((s: { fullName: string }) => s.fullName)).toEqual(['Anjali Guitarist']);
    expect(bySkill.body.data[0].skills).toEqual([{ id: guitar.id, name: 'Guitar' }]);

    const inactive = await api().get('/api/v1/students?status=INACTIVE').set(admin.auth);
    expect(inactive.body.data.map((s: { fullName: string }) => s.fullName)).toEqual(['Chetan Paused']);

    const search = await api().get('/api/v1/students?search=bhav').set(admin.auth);
    expect(search.body.meta.total).toBe(1);
  });

  it('requires authentication and rejects students and invalid queries', async () => {
    expect((await api().get('/api/v1/students')).status).toBe(401);
    const student = await createAndLogin({ roles: ['STUDENT'] });
    expect((await api().get('/api/v1/students').set(student.auth)).status).toBe(403);
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    expect((await api().get('/api/v1/students?pageSize=500').set(admin.auth)).status).toBe(400);
  });
});

describe('student self-access and restricted fields', () => {
  it('a student cannot read another student’s profile', async () => {
    const student = await createAndLogin({ roles: ['STUDENT'] });
    const other = await createTestUser({ roles: ['STUDENT'] });
    const otherId = await studentProfileIdOf(other.user.id);

    const res = await api().get(`/api/v1/students/${otherId}`).set(student.auth);
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).not.toContain(other.phone);
    expect((await api().get(`/api/v1/students/${otherId}/enrollments`).set(student.auth)).status).toBe(403);
    expect((await api().get(`/api/v1/students/${otherId}/emergency-contact`).set(student.auth)).status).toBe(403);
  });

  it('a student sees their own profile without documents or administrative data', async () => {
    const student = await createAndLogin({ roles: ['STUDENT'] });
    const id = await studentProfileIdOf(student.user.id);
    const res = await api().get(`/api/v1/students/${id}`).set(student.auth);
    expect(res.status).toBe(200);
    expect(res.body.data.view).toBe('self');
    expect(res.body.data).toHaveProperty('location');
    expect(res.body.data).not.toHaveProperty('documents');
    expect(res.body.data).not.toHaveProperty('account');
    expect((await api().get(`/api/v1/students/${id}/documents`).set(student.auth)).status).toBe(403);
  });

  it('a student can update permitted fields only', async () => {
    const student = await createAndLogin({ roles: ['STUDENT'] });
    const id = await studentProfileIdOf(student.user.id);
    const skill = await createSkill('Dance');
    const enrollment = await enroll(id, skill.id);

    const ok = await api().patch('/api/v1/profiles/me').set(student.auth).send({ city: 'Chennai', pinCode: '600001' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.studentProfile.location).toMatchObject({ city: 'Chennai', pinCode: '600001' });

    expect((await api().patch('/api/v1/profiles/me').set(student.auth).send({ dateOfBirth: '1990-01-01' })).status).toBe(400);
    expect((await api().patch(`/api/v1/students/${id}`).set(student.auth).send({ fullName: 'X Y' })).status).toBe(403);
    expect(
      (await api().patch(`/api/v1/students/${id}/status`).set(student.auth).send({ status: 'ACTIVE', reason: 'self' })).status,
    ).toBe(403);
    expect(
      (await api().patch(`/api/v1/enrollments/${enrollment.id}/status`).set(student.auth).send({ status: 'INACTIVE', reason: 'quit' }))
        .status,
    ).toBe(403);
    expect((await api().post(`/api/v1/students/${id}/enrollments`).set(student.auth).send({ skillId: skill.id })).status).toBe(403);
  });

  it('a deactivated student cannot log in and loses existing sessions', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const student = await createAndLogin({ roles: ['STUDENT'] });
    const id = await studentProfileIdOf(student.user.id);

    const res = await api().patch(`/api/v1/students/${id}/status`).set(admin.auth).send({ status: 'INACTIVE', reason: 'Left the academy' });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('INACTIVE');

    const login = await api().post('/api/v1/auth/login').send({ phone: student.phone, password: student.password });
    expect(login.status).toBe(403);
    expect(login.body.error.code).toBe('ACCOUNT_INACTIVE');
    expect((await api().get('/api/v1/auth/me').set(student.auth)).status).toBe(401);
  });
});

describe('enrollments', () => {
  it('rejects a duplicate student–skill enrollment (API and database constraint)', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const student = await createTestUser({ roles: ['STUDENT'] });
    const id = await studentProfileIdOf(student.user.id);
    const skill = await createSkill('Bharatanatyam');

    expect((await api().post(`/api/v1/students/${id}/enrollments`).set(admin.auth).send({ skillId: skill.id })).status).toBe(201);
    const dup = await api().post(`/api/v1/students/${id}/enrollments`).set(admin.auth).send({ skillId: skill.id });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('DUPLICATE_ENROLLMENT');

    await expect(enroll(id, skill.id)).rejects.toThrow(/Unique constraint/);
    expect(await prisma.enrollment.count()).toBe(1);
  });

  it('only active skills accept new enrollments', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const id = await studentProfileIdOf((await createTestUser({ roles: ['STUDENT'] })).user.id);
    const retired = await createSkill('Retired', 'INACTIVE');
    const res = await api().post(`/api/v1/students/${id}/enrollments`).set(admin.auth).send({ skillId: retired.id });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SKILL_INACTIVE');
  });

  it('deactivates and reactivates an enrollment, keeping history', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const id = await studentProfileIdOf((await createTestUser({ roles: ['STUDENT'] })).user.id);
    const skill = await createSkill('Singing');
    const created = await api().post(`/api/v1/students/${id}/enrollments`).set(admin.auth).send({ skillId: skill.id });
    const enrollmentId = created.body.data.id;

    const off = await api().patch(`/api/v1/enrollments/${enrollmentId}/status`).set(admin.auth).send({ status: 'INACTIVE', reason: 'Exam break' });
    expect(off.status).toBe(200);
    expect(off.body.data.inactivatedAt).not.toBeNull();
    const on = await api().patch(`/api/v1/enrollments/${enrollmentId}/status`).set(admin.auth).send({ status: 'ACTIVE', reason: 'Back' });
    expect(on.status).toBe(200);
    expect(on.body.data.statusHistory.map((h: { toStatus: string }) => h.toStatus)).toEqual(['ACTIVE', 'INACTIVE', 'ACTIVE']);
    expect(await prisma.enrollment.count()).toBe(1); // reactivated, never duplicated
  });
});

describe('guardians and emergency contacts', () => {
  it('never leaves a minor without a guardian and deactivates instead of deleting', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const created = await api()
      .post('/api/v1/students')
      .set(admin.auth)
      .send(newStudent({ dateOfBirth: minorDob(), guardians: [sampleGuardian()] }));
    const id = created.body.data.student.id;
    const firstGuardian = created.body.data.student.guardians[0].id;

    const blocked = await api().delete(`/api/v1/students/${id}/guardians/${firstGuardian}`).set(admin.auth).send({ reason: 'Moved' });
    expect(blocked.status).toBe(400);
    expect(blocked.body.error.code).toBe('GUARDIAN_REQUIRED');

    const second = await api().post(`/api/v1/students/${id}/guardians`).set(admin.auth).send({ ...sampleGuardian(), relationship: 'FATHER' });
    expect(second.status).toBe(201);
    const removed = await api().delete(`/api/v1/students/${id}/guardians/${firstGuardian}`).set(admin.auth).send({ reason: 'Moved abroad' });
    expect(removed.status).toBe(200);
    expect(removed.body.data.active).toBe(false);

    expect((await api().get(`/api/v1/students/${id}/guardians`).set(admin.auth)).body.data).toHaveLength(1);
    expect((await api().get(`/api/v1/students/${id}/guardians?includeInactive=true`).set(admin.auth)).body.data).toHaveLength(2);
    expect(await prisma.guardian.count({ where: { studentProfileId: id } })).toBe(2); // history kept
  });

  it('replaces emergency contacts but always requires at least one', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const id = await studentProfileIdOf((await createTestUser({ roles: ['STUDENT'] })).user.id);
    const empty = await api().put(`/api/v1/students/${id}/emergency-contact`).set(admin.auth).send({ emergencyContacts: [] });
    expect(empty.status).toBe(400);
    const ok = await api()
      .put(`/api/v1/students/${id}/emergency-contact`)
      .set(admin.auth)
      .send({ emergencyContacts: [{ name: 'New Contact', relationship: 'Uncle', phone: randomPhone() }] });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toEqual([expect.objectContaining({ name: 'New Contact' })]);
  });

  it('a date-of-birth correction that makes the student a minor requires a guardian', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const id = await studentProfileIdOf((await createTestUser({ roles: ['STUDENT'] })).user.id);
    const res = await api().patch(`/api/v1/students/${id}`).set(admin.auth).send({ dateOfBirth: minorDob() });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('GUARDIAN_REQUIRED');
  });
});
