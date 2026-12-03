import { describe, expect, it } from 'vitest';
import { prisma } from '../src/database/prisma.js';
import {
  api,
  createAndLogin,
  createTestUser,
  DEFAULT_PASSWORD,
  randomPhone,
  sampleGuardian,
  studentPayload,
} from './helpers.js';

function minorDob() {
  const d = new Date();
  return `${d.getUTCFullYear() - 10}-01-15`;
}

describe('POST /users (admin creates accounts)', () => {
  it('creates a student with a server-generated temporary password that must be changed', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const payload = studentPayload();

    const res = await api().post('/api/v1/users').set(admin.auth).send(payload);

    expect(res.status).toBe(201);
    expect(res.body.data.user).toMatchObject({ roles: ['STUDENT'], mustChangePassword: true, status: 'ACTIVE' });
    expect(res.body.data.user.studentProfile.emergencyContacts).toHaveLength(1);
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash/);
    const { temporaryPassword } = res.body.data;
    expect(temporaryPassword).toMatch(/^.{14}$/);

    const login = await api().post('/api/v1/auth/login').send({ phone: payload.phone, password: temporaryPassword });
    expect(login.status).toBe(200);
    expect(login.body.data.user.mustChangePassword).toBe(true);
    expect(await prisma.auditLog.count({ where: { action: 'user.created' } })).toBe(1);
  });

  it('creates a main teacher (TeacherProfile with isMainTeacher) and a sub-teacher', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const main = await api()
      .post('/api/v1/users')
      .set(admin.auth)
      .send({ fullName: 'Main Teacher', phone: randomPhone(), roles: ['MAIN_TEACHER'], teacherProfile: { qualification: 'MA Dance' } });
    const sub = await api()
      .post('/api/v1/users')
      .set(admin.auth)
      .send({ fullName: 'Sub Teacher', phone: randomPhone(), roles: ['SUB_TEACHER'] });

    expect(main.status).toBe(201);
    expect(main.body.data.user.teacherProfile).toMatchObject({ isMainTeacher: true, qualification: 'MA Dance' });
    expect(sub.status).toBe(201);
    expect(sub.body.data.user.teacherProfile.isMainTeacher).toBe(false);
  });

  it('rejects a duplicate phone number, including differently formatted duplicates', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const { phone } = await createTestUser({ roles: ['STUDENT'] });

    const exact = await api().post('/api/v1/users').set(admin.auth).send(studentPayload({ phone }));
    const reformatted = await api()
      .post('/api/v1/users')
      .set(admin.auth)
      .send(studentPayload({ phone: `0${phone.slice(3)}` }));

    for (const res of [exact, reformatted]) {
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('PHONE_ALREADY_EXISTS');
    }
    expect(await prisma.user.count({ where: { phone } })).toBe(1);
  });

  it('requires at least one guardian for a student under 18', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });

    const withoutGuardian = await api().post('/api/v1/users').set(admin.auth).send(studentPayload({ dateOfBirth: minorDob() }));
    expect(withoutGuardian.status).toBe(400);

    const withGuardian = await api()
      .post('/api/v1/users')
      .set(admin.auth)
      .send(studentPayload({ dateOfBirth: minorDob(), guardians: [sampleGuardian()] }));
    expect(withGuardian.status).toBe(201);
    const guardian = withGuardian.body.data.user.studentProfile.guardians[0];
    expect(guardian.consentMetadata).toMatchObject({ consentGiven: true, method: 'IN_PERSON', recordedByUserId: admin.user.id });
    expect(withGuardian.body.data.user.studentProfile.isMinor).toBe(true);
  });

  it('requires an emergency contact for students', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const payload = studentPayload();
    payload.studentProfile.emergencyContacts = [];
    const res = await api().post('/api/v1/users').set(admin.auth).send(payload);
    expect(res.status).toBe(400);
  });

  it('rejects conflicting MAIN_TEACHER + SUB_TEACHER roles', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const res = await api()
      .post('/api/v1/users')
      .set(admin.auth)
      .send({ fullName: 'Confused Teacher', phone: randomPhone(), roles: ['MAIN_TEACHER', 'SUB_TEACHER'] });
    expect(res.status).toBe(400);
  });
});

describe('user management', () => {
  it('lists users with pagination and role filter', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    await createTestUser({ roles: ['STUDENT'] });
    await createTestUser({ roles: ['STUDENT'] });
    await createTestUser({ roles: ['SUB_TEACHER'] });

    const all = await api().get('/api/v1/users').set(admin.auth);
    expect(all.status).toBe(200);
    expect(all.body.meta.total).toBe(4);

    const students = await api().get('/api/v1/users?role=STUDENT&pageSize=1').set(admin.auth);
    expect(students.body.meta).toMatchObject({ total: 2, pageSize: 1, totalPages: 2 });
    expect(students.body.data).toHaveLength(1);
  });

  it('one identity can hold several roles (teacher who is also a student)', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const { user } = await createTestUser({ roles: ['SUB_TEACHER'] });

    const res = await api()
      .patch(`/api/v1/users/${user.id}`)
      .set(admin.auth)
      .send({
        roles: ['SUB_TEACHER', 'STUDENT'],
        studentProfile: {
          dateOfBirth: '1995-05-05',
          emergencyContacts: [{ name: 'Someone', relationship: 'Friend', phone: randomPhone() }],
        },
      });

    expect(res.status).toBe(200);
    expect(res.body.data.roles).toEqual(['SUB_TEACHER', 'STUDENT']);
    expect(await prisma.user.count()).toBe(2); // no duplicate identity
  });

  it('promotes a sub-teacher to main teacher', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const { user } = await createTestUser({ roles: ['SUB_TEACHER'] });
    const res = await api().patch(`/api/v1/users/${user.id}`).set(admin.auth).send({ roles: ['MAIN_TEACHER'] });
    expect(res.status).toBe(200);
    expect(res.body.data.roles).toEqual(['MAIN_TEACHER']);
  });

  it('prevents an admin from removing their own admin role or changing their own status', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN', 'MAIN_TEACHER'] });
    const roles = await api().patch(`/api/v1/users/${admin.user.id}`).set(admin.auth).send({ roles: ['MAIN_TEACHER'] });
    expect(roles.status).toBe(400);
    const status = await api()
      .patch(`/api/v1/users/${admin.user.id}/status`)
      .set(admin.auth)
      .send({ status: 'SUSPENDED', reason: 'testing' });
    expect(status.status).toBe(400);
  });

  it('suspending a user revokes their sessions immediately and is audited with a reason', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const student = await createAndLogin({ roles: ['STUDENT'] });
    expect((await api().get('/api/v1/profiles/me').set(student.auth)).status).toBe(200);

    const res = await api()
      .patch(`/api/v1/users/${student.user.id}/status`)
      .set(admin.auth)
      .send({ status: 'SUSPENDED', reason: 'Fee dispute under review' });

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('SUSPENDED');
    expect((await api().get('/api/v1/profiles/me').set(student.auth)).status).toBe(401);
    expect((await api().post('/api/v1/auth/refresh').set('Cookie', student.cookie)).status).toBe(401);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'user.status_changed' } });
    expect(audit.reason).toBe('Fee dispute under review');
  });

  it('admin password reset issues a temporary password and signs the user out', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const teacher = await createAndLogin({ roles: ['SUB_TEACHER'] });

    const res = await api().post(`/api/v1/users/${teacher.user.id}/reset-password`).set(admin.auth);
    expect(res.status).toBe(200);
    const { temporaryPassword } = res.body.data;

    expect((await api().get('/api/v1/auth/me').set(teacher.auth)).status).toBe(401);
    expect((await api().post('/api/v1/auth/login').send({ phone: teacher.phone, password: DEFAULT_PASSWORD })).status).toBe(401);
    const login = await api().post('/api/v1/auth/login').send({ phone: teacher.phone, password: temporaryPassword });
    expect(login.status).toBe(200);
    expect(login.body.data.user.mustChangePassword).toBe(true);
  });

  it('updates guardians by id and keeps the minor-guardian invariant', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const created = await api()
      .post('/api/v1/users')
      .set(admin.auth)
      .send(studentPayload({ dateOfBirth: minorDob(), guardians: [sampleGuardian()] }));
    const userId = created.body.data.user.id;
    const guardianId = created.body.data.user.studentProfile.guardians[0].id;

    const removeAll = await api().patch(`/api/v1/users/${userId}`).set(admin.auth).send({ studentProfile: { guardians: [] } });
    expect(removeAll.status).toBe(400);

    const rename = await api()
      .patch(`/api/v1/users/${userId}`)
      .set(admin.auth)
      .send({ studentProfile: { guardians: [{ ...sampleGuardian(), id: guardianId, name: 'Renamed Guardian' }] } });
    expect(rename.status).toBe(200);
    expect(rename.body.data.studentProfile.guardians).toEqual([expect.objectContaining({ id: guardianId, name: 'Renamed Guardian' })]);
  });

  it('returns 404 for a non-existent user and 400 for a malformed id', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    expect((await api().get('/api/v1/users/7d1b2f8e-1c1a-4c1e-9a55-1d6f0c9b0a11').set(admin.auth)).status).toBe(404);
    expect((await api().get('/api/v1/users/not-a-uuid').set(admin.auth)).status).toBe(400);
  });
});
