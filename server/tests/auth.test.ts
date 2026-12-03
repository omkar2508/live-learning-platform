import { describe, expect, it } from 'vitest';
import { prisma } from '../src/database/prisma.js';
import { api, createAndLogin, createTestUser, DEFAULT_PASSWORD, login, randomPhone, refreshCookieFrom } from './helpers.js';

describe('POST /auth/login', () => {
  it('signs in with phone + password, returns an access token and sets an HttpOnly refresh cookie', async () => {
    const { phone, user } = await createTestUser({ roles: ['ADMIN'] });

    const res = await api().post('/api/v1/auth/login').send({ phone, password: DEFAULT_PASSWORD });

    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toEqual(expect.any(String));
    expect(res.body.data.user).toMatchObject({ id: user.id, roles: ['ADMIN'], primaryRole: 'ADMIN' });
    const cookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('llp_rt='));
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);

    const updated = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(updated.lastLoginAt).not.toBeNull();
  });

  it('accepts differently formatted versions of the same phone number', async () => {
    const { phone } = await createTestUser({ roles: ['STUDENT'] });
    const national = phone.slice(3); // +91XXXXXXXXXX -> XXXXXXXXXX
    const res = await api()
      .post('/api/v1/auth/login')
      .send({ phone: `0${national.slice(0, 5)} ${national.slice(5)}`, password: DEFAULT_PASSWORD });
    expect(res.status).toBe(200);
  });

  it('never exposes the password hash', async () => {
    const { phone } = await createTestUser({ roles: ['STUDENT'] });
    const res = await api().post('/api/v1/auth/login').send({ phone, password: DEFAULT_PASSWORD });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|argon2/);
  });

  it('rejects a wrong password and an unknown phone with the same generic error', async () => {
    const { phone } = await createTestUser({ roles: ['STUDENT'] });

    const wrongPassword = await api().post('/api/v1/auth/login').send({ phone, password: 'WrongPassw0rd!' });
    const unknownPhone = await api().post('/api/v1/auth/login').send({ phone: randomPhone(), password: DEFAULT_PASSWORD });

    for (const res of [wrongPassword, unknownPhone]) {
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
      expect(res.body.error.message).toBe('Invalid phone number or password');
    }
    expect(await prisma.auditLog.count({ where: { action: 'auth.login_failed' } })).toBe(2);
  });

  it('rejects login for a suspended user', async () => {
    const { phone } = await createTestUser({ roles: ['STUDENT'], status: 'SUSPENDED' });
    const res = await api().post('/api/v1/auth/login').send({ phone, password: DEFAULT_PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_SUSPENDED');
    expect(await prisma.authSession.count()).toBe(0);
  });

  it('rejects login for an inactive user', async () => {
    const { phone } = await createTestUser({ roles: ['SUB_TEACHER'], status: 'INACTIVE' });
    const res = await api().post('/api/v1/auth/login').send({ phone, password: DEFAULT_PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_INACTIVE');
  });

  it('validates the request body', async () => {
    const res = await api().post('/api/v1/auth/login').send({ phone: 'abc' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rate-limits repeated failed attempts for the same phone', async () => {
    const { phone } = await createTestUser({ roles: ['STUDENT'] });
    for (let i = 0; i < 5; i++) {
      const res = await api().post('/api/v1/auth/login').send({ phone, password: 'WrongPassw0rd!' });
      expect(res.status).toBe(401);
    }
    const blocked = await api().post('/api/v1/auth/login').send({ phone, password: DEFAULT_PASSWORD });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
  });
});

describe('session lifecycle', () => {
  it('GET /auth/me returns the current user with a valid token and 401 without one', async () => {
    const { auth, user } = await createAndLogin({ roles: ['MAIN_TEACHER'] });

    const ok = await api().get('/api/v1/auth/me').set(auth);
    expect(ok.status).toBe(200);
    expect(ok.body.data.user).toMatchObject({ id: user.id, roles: ['MAIN_TEACHER'] });

    expect((await api().get('/api/v1/auth/me')).status).toBe(401);
    expect((await api().get('/api/v1/auth/me').set('Authorization', 'Bearer not-a-jwt')).status).toBe(401);
  });

  it('refresh rotates the refresh token and issues a new access token', async () => {
    const { cookie } = await createAndLogin({ roles: ['STUDENT'] });

    const res = await api().post('/api/v1/auth/refresh').set('Cookie', cookie);
    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toEqual(expect.any(String));
    const rotated = refreshCookieFrom(res.headers['set-cookie']);
    expect(rotated).not.toBe(cookie);

    const again = await api().post('/api/v1/auth/refresh').set('Cookie', rotated);
    expect(again.status).toBe(200);
  });

  it('detects reuse of an old refresh token and revokes the session', async () => {
    const { cookie, auth } = await createAndLogin({ roles: ['STUDENT'] });
    const first = await api().post('/api/v1/auth/refresh').set('Cookie', cookie);
    expect(first.status).toBe(200);

    // Move the rotation outside the concurrent-tab grace window.
    await prisma.authSession.updateMany({ data: { rotatedAt: new Date(Date.now() - 60_000) } });

    const reuse = await api().post('/api/v1/auth/refresh').set('Cookie', cookie);
    expect(reuse.status).toBe(401);
    const session = await prisma.authSession.findFirstOrThrow();
    expect(session.revokedReason).toBe('refresh_token_reuse');
    // The legitimate holder is signed out too.
    expect((await api().get('/api/v1/auth/me').set(auth)).status).toBe(401);
  });

  it('logout revokes the session: refresh and access tokens stop working', async () => {
    const { cookie, auth } = await createAndLogin({ roles: ['ADMIN'] });

    const res = await api().post('/api/v1/auth/logout').set('Cookie', cookie);
    expect(res.status).toBe(204);

    expect((await api().post('/api/v1/auth/refresh').set('Cookie', cookie)).status).toBe(401);
    expect((await api().get('/api/v1/auth/me').set(auth)).status).toBe(401);
  });

  it('refresh without a cookie is rejected', async () => {
    expect((await api().post('/api/v1/auth/refresh')).status).toBe(401);
  });
});

describe('POST /auth/change-password', () => {
  it('changes the password, keeps the current session and revokes other sessions', async () => {
    const { phone, auth } = await createAndLogin({ roles: ['STUDENT'] });
    const other = await login(phone);
    const newPassword = 'An0therStrongPass';

    const res = await api()
      .post('/api/v1/auth/change-password')
      .set(auth)
      .send({ currentPassword: DEFAULT_PASSWORD, newPassword });

    expect(res.status).toBe(200);
    expect(res.body.data.otherSessionsRevoked).toBe(1);
    expect((await api().get('/api/v1/auth/me').set(auth)).status).toBe(200);
    expect((await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${other.accessToken}`)).status).toBe(401);

    expect((await api().post('/api/v1/auth/login').send({ phone, password: DEFAULT_PASSWORD })).status).toBe(401);
    expect((await api().post('/api/v1/auth/login').send({ phone, password: newPassword })).status).toBe(200);
  });

  it('rejects an incorrect current password', async () => {
    const { auth } = await createAndLogin({ roles: ['STUDENT'] });
    const res = await api()
      .post('/api/v1/auth/change-password')
      .set(auth)
      .send({ currentPassword: 'NotMyPassw0rd', newPassword: 'An0therStrongPass' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('enforces the password policy', async () => {
    const { auth } = await createAndLogin({ roles: ['STUDENT'] });
    const weak = await api()
      .post('/api/v1/auth/change-password')
      .set(auth)
      .send({ currentPassword: DEFAULT_PASSWORD, newPassword: 'short' });
    expect(weak.status).toBe(400);
    expect(weak.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects a password containing the phone number', async () => {
    const { auth, phone } = await createAndLogin({ roles: ['STUDENT'] });
    const res = await api()
      .post('/api/v1/auth/change-password')
      .set(auth)
      .send({ currentPassword: DEFAULT_PASSWORD, newPassword: `Ab${phone.slice(3)}` });
    expect(res.status).toBe(400);
  });

  it('users with a temporary password can only reach me/change-password until they change it', async () => {
    const { auth } = await createAndLogin({ roles: ['STUDENT'], mustChangePassword: true });

    const blocked = await api().get('/api/v1/profiles/me').set(auth);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
    expect((await api().get('/api/v1/auth/me').set(auth)).status).toBe(200);

    const changed = await api()
      .post('/api/v1/auth/change-password')
      .set(auth)
      .send({ currentPassword: DEFAULT_PASSWORD, newPassword: 'MyOwnPassw0rd' });
    expect(changed.status).toBe(200);
    expect((await api().get('/api/v1/profiles/me').set(auth)).status).toBe(200);
  });
});
