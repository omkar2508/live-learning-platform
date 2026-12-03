import { describe, expect, it } from 'vitest';
import { Permission, hasPermissions } from '../src/common/rbac/permissions.js';
import { api, createAndLogin, createTestUser, randomPhone, studentPayload } from './helpers.js';

describe('permission map', () => {
  it('grants user administration to ADMIN only', () => {
    expect(hasPermissions(['ADMIN'], [Permission.USERS_CREATE, Permission.USERS_RESET_PASSWORD])).toBe(true);
    expect(hasPermissions(['MAIN_TEACHER'], [Permission.USERS_CREATE])).toBe(false);
    expect(hasPermissions(['SUB_TEACHER'], [Permission.USERS_READ])).toBe(false);
    expect(hasPermissions(['STUDENT'], [Permission.USERS_READ])).toBe(false);
    expect(hasPermissions(['STUDENT'], [Permission.PROFILE_READ_OWN, Permission.PROFILE_UPDATE_OWN])).toBe(true);
  });
});

describe('unauthenticated access', () => {
  it.each([
    ['get', '/api/v1/users'],
    ['get', '/api/v1/users/7d1b2f8e-1c1a-4c1e-9a55-1d6f0c9b0a11'],
    ['post', '/api/v1/users'],
    ['get', '/api/v1/profiles/me'],
    ['patch', '/api/v1/profiles/me'],
    ['post', '/api/v1/auth/change-password'],
  ] as const)('%s %s returns 401', async (method, path) => {
    const res = await api()[method](path).send({});
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });
});

describe('student access', () => {
  it('cannot access another user’s record', async () => {
    const student = await createAndLogin({ roles: ['STUDENT'] });
    const { user: other } = await createTestUser({ roles: ['STUDENT'] });

    const res = await api().get(`/api/v1/users/${other.id}`).set(student.auth);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect(JSON.stringify(res.body)).not.toContain(other.phone);
  });

  it('can read their own record and profile', async () => {
    const student = await createAndLogin({ roles: ['STUDENT'] });
    expect((await api().get(`/api/v1/users/${student.user.id}`).set(student.auth)).status).toBe(200);
    const me = await api().get('/api/v1/profiles/me').set(student.auth);
    expect(me.status).toBe(200);
    expect(me.body.data.studentProfile).not.toBeNull();
  });

  it('cannot list, create, update or administer users', async () => {
    const student = await createAndLogin({ roles: ['STUDENT'] });
    const { user: other } = await createTestUser({ roles: ['STUDENT'] });

    const attempts = await Promise.all([
      api().get('/api/v1/users').set(student.auth),
      api().post('/api/v1/users').set(student.auth).send(studentPayload()),
      api().patch(`/api/v1/users/${other.id}`).set(student.auth).send({ fullName: 'Hacked' }),
      api().patch(`/api/v1/users/${student.user.id}`).set(student.auth).send({ roles: ['ADMIN'] }),
      api().patch(`/api/v1/users/${other.id}/status`).set(student.auth).send({ status: 'SUSPENDED', reason: 'nope' }),
      api().post(`/api/v1/users/${other.id}/reset-password`).set(student.auth),
    ]);
    for (const res of attempts) expect(res.status).toBe(403);
  });

  it('can update only self-service profile fields', async () => {
    const student = await createAndLogin({ roles: ['STUDENT'] });

    const ok = await api().patch('/api/v1/profiles/me').set(student.auth).send({ fullName: 'Updated Name', email: 'me@example.com' });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ fullName: 'Updated Name', email: 'me@example.com', emailVerified: false });

    expect((await api().patch('/api/v1/profiles/me').set(student.auth).send({ phone: randomPhone() })).status).toBe(400);
    expect((await api().patch('/api/v1/profiles/me').set(student.auth).send({ qualification: 'PhD' })).status).toBe(400);
  });
});

describe('teacher access', () => {
  it('sub-teacher cannot list users yet (assigned-student access arrives in a later module)', async () => {
    const sub = await createAndLogin({ roles: ['SUB_TEACHER'] });
    const { user: student } = await createTestUser({ roles: ['STUDENT'] });
    expect((await api().get('/api/v1/users').set(sub.auth)).status).toBe(403);
    expect((await api().get(`/api/v1/users/${student.id}`).set(sub.auth)).status).toBe(403);
  });

  it('main teacher can read students and teachers but not administrators', async () => {
    const main = await createAndLogin({ roles: ['MAIN_TEACHER'] });
    const { user: student } = await createTestUser({ roles: ['STUDENT'] });
    const { user: admin } = await createTestUser({ roles: ['ADMIN'] });

    const list = await api().get('/api/v1/users').set(main.auth);
    expect(list.status).toBe(200);
    const ids = list.body.data.map((u: { id: string }) => u.id);
    expect(ids).toContain(student.id);
    expect(ids).not.toContain(admin.id);

    expect((await api().get(`/api/v1/users/${student.id}`).set(main.auth)).status).toBe(200);
    expect((await api().get(`/api/v1/users/${admin.id}`).set(main.auth)).status).toBe(403);
  });

  it('main teacher cannot create users, change status or reset passwords', async () => {
    const main = await createAndLogin({ roles: ['MAIN_TEACHER'] });
    const { user: student } = await createTestUser({ roles: ['STUDENT'] });

    expect((await api().post('/api/v1/users').set(main.auth).send(studentPayload())).status).toBe(403);
    expect(
      (await api().patch(`/api/v1/users/${student.id}/status`).set(main.auth).send({ status: 'SUSPENDED', reason: 'x'.repeat(5) }))
        .status,
    ).toBe(403);
    expect((await api().post(`/api/v1/users/${student.id}/reset-password`).set(main.auth)).status).toBe(403);
  });
});
