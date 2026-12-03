import { describe, expect, it } from 'vitest';
import { prisma } from '../src/database/prisma.js';
import { api, createAndLogin, createTestUser, DEFAULT_PASSWORD, outbox, randomPhone } from './helpers.js';

const NEW_PASSWORD = 'BrandNewPassw0rd';

function tokenFromLastEmail(): string {
  const message = outbox().at(-1);
  if (!message) throw new Error('No email sent');
  const match = /token=([\w%-]+)/.exec(message.text);
  if (!match?.[1]) throw new Error('No token in email');
  return decodeURIComponent(match[1]);
}

async function requestReset(phone: string) {
  return api().post('/api/v1/auth/forgot-password').send({ phone });
}

describe('password reset via verified email', () => {
  it('emails a single-use link that resets the password and signs out all sessions', async () => {
    const { phone, auth } = await createAndLogin({ roles: ['STUDENT'], email: 'student@example.com', emailVerified: true });

    const res = await requestReset(phone);
    expect(res.status).toBe(202);
    expect(outbox()).toHaveLength(1);
    expect(outbox()[0]!.to).toBe('student@example.com');

    const token = tokenFromLastEmail();
    // Only a hash is stored, never the raw token.
    expect(await prisma.passwordResetToken.count({ where: { tokenHash: token } })).toBe(0);

    const reset = await api().post('/api/v1/auth/reset-password').send({ token, newPassword: NEW_PASSWORD });
    expect(reset.status).toBe(200);

    expect((await api().get('/api/v1/auth/me').set(auth)).status).toBe(401);
    expect((await api().post('/api/v1/auth/login').send({ phone, password: DEFAULT_PASSWORD })).status).toBe(401);
    expect((await api().post('/api/v1/auth/login').send({ phone, password: NEW_PASSWORD })).status).toBe(200);
  });

  it('rejects reuse of an already-used token', async () => {
    const { phone } = await createTestUser({ roles: ['STUDENT'], email: 's@example.com', emailVerified: true });
    await requestReset(phone);
    const token = tokenFromLastEmail();

    expect((await api().post('/api/v1/auth/reset-password').send({ token, newPassword: NEW_PASSWORD })).status).toBe(200);
    const reuse = await api().post('/api/v1/auth/reset-password').send({ token, newPassword: 'YetAn0therPass' });
    expect(reuse.status).toBe(400);
    expect(reuse.body.error.code).toBe('INVALID_RESET_TOKEN');
  });

  it('rejects an expired token', async () => {
    const { phone } = await createTestUser({ roles: ['STUDENT'], email: 's@example.com', emailVerified: true });
    await requestReset(phone);
    const token = tokenFromLastEmail();
    await prisma.passwordResetToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });

    const res = await api().post('/api/v1/auth/reset-password').send({ token, newPassword: NEW_PASSWORD });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_RESET_TOKEN');
    expect((await api().post('/api/v1/auth/login').send({ phone, password: DEFAULT_PASSWORD })).status).toBe(200);
  });

  it('invalidates the previous link when a new one is requested', async () => {
    const { phone } = await createTestUser({ roles: ['STUDENT'], email: 's@example.com', emailVerified: true });
    await requestReset(phone);
    const first = tokenFromLastEmail();
    await requestReset(phone);
    const second = tokenFromLastEmail();

    expect((await api().post('/api/v1/auth/reset-password').send({ token: first, newPassword: NEW_PASSWORD })).status).toBe(400);
    expect((await api().post('/api/v1/auth/reset-password').send({ token: second, newPassword: NEW_PASSWORD })).status).toBe(200);
  });

  it('rejects a made-up token', async () => {
    const res = await api()
      .post('/api/v1/auth/reset-password')
      .send({ token: 'x'.repeat(43), newPassword: NEW_PASSWORD });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_RESET_TOKEN');
  });

  it('responds identically for unknown phones and accounts without a verified email (no enumeration)', async () => {
    const { phone: unverified } = await createTestUser({ roles: ['STUDENT'], email: 'u@example.com', emailVerified: false });
    const { phone: noEmail } = await createTestUser({ roles: ['STUDENT'] });

    const responses = await Promise.all([requestReset(randomPhone()), requestReset(unverified), requestReset(noEmail)]);
    for (const res of responses) {
      expect(res.status).toBe(202);
      expect(res.body).toEqual(responses[0]!.body);
    }
    expect(outbox()).toHaveLength(0);
  });
});
