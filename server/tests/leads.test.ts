import { describe, expect, it } from 'vitest';
import { prisma } from '../src/database/prisma.js';
import { api, createAndLogin, createLeadSource, createSkill, insertLead, randomPhone } from './helpers.js';

async function arrange() {
  const admin = await createAndLogin({ roles: ['ADMIN'] });
  const skill = await createSkill('Bharatanatyam');
  const source = await createLeadSource('Instagram');
  const newLead = (overrides: Record<string, unknown> = {}) => ({
    fullName: 'Asha Menon',
    phone: randomPhone(),
    interestedSkillId: skill.id,
    sourceId: source.id,
    ...overrides,
  });
  return { admin, skill, source, newLead };
}

describe('leads', () => {
  it('creates a valid lead without creating any user or student', async () => {
    const { admin, newLead } = await arrange();
    const users = await prisma.user.count();
    const res = await api().post('/api/v1/leads').set(admin.auth).send(newLead({ email: 'asha@example.com', notes: 'Saw the reel' }));
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'NEW', fullName: 'Asha Menon', interestedSkill: { name: 'Bharatanatyam' }, source: { name: 'Instagram' } });
    expect(res.body.data.code).toMatch(/^LEAD-/);
    expect(await prisma.user.count()).toBe(users);
    expect(await prisma.studentProfile.count()).toBe(0);
  });

  it.each([
    ['invalid phone', { phone: '12ab' }],
    ['invalid email', { email: 'not-an-email' }],
    ['missing name', { fullName: '' }],
  ])('rejects %s', async (_l, overrides) => {
    const { admin, newLead } = await arrange();
    const res = await api().post('/api/v1/leads').set(admin.auth).send(newLead(overrides));
    expect(res.status).toBe(400);
  });

  it('rejects unknown or inactive skills and sources', async () => {
    const { admin, newLead } = await arrange();
    const inactive = await createSkill('Retired', 'INACTIVE');
    expect((await api().post('/api/v1/leads').set(admin.auth).send(newLead({ interestedSkillId: '7d1b2f8e-1c1a-4c1e-9a55-1d6f0c9b0a11' }))).status).toBe(400);
    expect((await api().post('/api/v1/leads').set(admin.auth).send(newLead({ interestedSkillId: inactive.id }))).body.error.code).toBe('SKILL_INACTIVE');
    expect((await api().post('/api/v1/leads').set(admin.auth).send(newLead({ sourceId: '7d1b2f8e-1c1a-4c1e-9a55-1d6f0c9b0a11' }))).status).toBe(400);
  });

  it('refuses a second live lead for the same phone (reopen instead)', async () => {
    const { admin, newLead } = await arrange();
    const phone = randomPhone();
    expect((await api().post('/api/v1/leads').set(admin.auth).send(newLead({ phone }))).status).toBe(201);
    const dup = await api().post('/api/v1/leads').set(admin.auth).send(newLead({ phone }));
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('LEAD_ALREADY_EXISTS');
  });

  it('applies valid status transitions and rejects invalid ones', async () => {
    const { admin, newLead } = await arrange();
    const id = (await api().post('/api/v1/leads').set(admin.auth).send(newLead())).body.data.id;
    const status = (body: Record<string, unknown>) => api().patch(`/api/v1/leads/${id}/status`).set(admin.auth).send(body);

    const jump = await status({ status: 'DEMO_DONE' });
    expect(jump.status).toBe(409);
    expect(jump.body.error.code).toBe('INVALID_STATUS_TRANSITION');
    expect((await status({ status: 'CONVERTED' })).status).toBe(409);

    expect((await status({ status: 'CONTACTED' })).body.data.status).toBe('CONTACTED');
    expect((await status({ status: 'CLOSED' })).status).toBe(400); // reason required
    expect((await status({ status: 'CLOSED', reason: 'Not interested now' })).body.data.status).toBe('CLOSED');
    // A closed lead can be reopened without creating anything new.
    expect((await status({ status: 'CONTACTED' })).body.data.status).toBe('CONTACTED');
    expect(await prisma.lead.count()).toBe(1);

    const detail = await api().get(`/api/v1/leads/${id}`).set(admin.auth);
    expect(detail.body.data.statusHistory.map((h: { toStatus: string }) => h.toStatus)).toEqual(['CONTACTED', 'CLOSED', 'CONTACTED', 'NEW']);
  });

  it('records interaction history without overwriting, moves NEW → CONTACTED and sets follow-ups', async () => {
    const { admin, newLead } = await arrange();
    const id = (await api().post('/api/v1/leads').set(admin.auth).send(newLead())).body.data.id;
    const next = new Date(Date.now() + 2 * 86_400_000).toISOString();

    const first = await api().post(`/api/v1/leads/${id}/interactions`).set(admin.auth).send({ interactionType: 'PHONE_CALL', notes: 'Asked about fees', nextFollowUpAt: next });
    expect(first.status).toBe(201);
    await api().post(`/api/v1/leads/${id}/interactions`).set(admin.auth).send({ interactionType: 'WHATSAPP', notes: 'Shared the timetable' });

    const history = await api().get(`/api/v1/leads/${id}/interactions`).set(admin.auth);
    expect(history.body.data.map((i: { notes: string }) => i.notes)).toEqual(['Shared the timetable', 'Asked about fees']);
    const lead = await api().get(`/api/v1/leads/${id}`).set(admin.auth);
    expect(lead.body.data.status).toBe('CONTACTED');
    expect(lead.body.data.lastContactAt).not.toBeNull();
    expect(lead.body.data.nextFollowUpAt).toBeNull(); // the second interaction completed the follow-up

    const future = await api().post(`/api/v1/leads/${id}/interactions`).set(admin.auth).send({ interactionType: 'EMAIL', notes: 'x'.repeat(5), interactionDate: new Date(Date.now() + 86_400_000).toISOString() });
    expect(future.status).toBe(400);
  });

  it('identifies overdue, today and upcoming follow-ups in lists and the summary', async () => {
    const { admin, skill, source } = await arrange();
    const mk = async (offsetDays: number | null, status: 'NEW' | 'CONTACTED' = 'CONTACTED') => {
      const lead = await insertLead({ skillId: skill.id, sourceId: source.id, createdBy: admin.user.id, status });
      if (offsetDays !== null) {
        await prisma.lead.update({ where: { id: lead.id }, data: { nextFollowUpAt: new Date(Date.now() + offsetDays * 86_400_000) } });
      }
      return lead;
    };
    const overdue = await mk(-3);
    await mk(5);
    await mk(null);
    const closed = await mk(-3);
    await prisma.lead.update({ where: { id: closed.id }, data: { status: 'CLOSED' } });

    const res = await api().get('/api/v1/leads?followUp=overdue').set(admin.auth);
    expect(res.body.data.map((l: { id: string }) => l.id)).toEqual([overdue.id]);
    expect(res.body.data[0].followUpState).toBe('overdue');
    expect((await api().get('/api/v1/leads?followUp=upcoming').set(admin.auth)).body.meta.total).toBe(1);

    const summary = await api().get('/api/v1/leads/summary').set(admin.auth);
    expect(summary.body.data).toMatchObject({ total: 4, overdueFollowUps: 1, byStatus: { CONTACTED: 3, CLOSED: 1 } });
  });

  it('filters by status, skill, source and search with pagination and sorting', async () => {
    const { admin, skill, source, newLead } = await arrange();
    const guitar = await createSkill('Guitar');
    const other = await createLeadSource('Referral');
    await api().post('/api/v1/leads').set(admin.auth).send(newLead({ fullName: 'Ravi Kumar' }));
    await api().post('/api/v1/leads').set(admin.auth).send(newLead({ fullName: 'Guitar Guy', interestedSkillId: guitar.id, sourceId: other.id }));

    expect((await api().get(`/api/v1/leads?skillId=${guitar.id}`).set(admin.auth)).body.data.map((l: { fullName: string }) => l.fullName)).toEqual(['Guitar Guy']);
    expect((await api().get(`/api/v1/leads?sourceId=${source.id}`).set(admin.auth)).body.meta.total).toBe(1);
    expect((await api().get('/api/v1/leads?search=ravi').set(admin.auth)).body.meta.total).toBe(1);
    expect((await api().get('/api/v1/leads?status=NEW&pageSize=1&sort=nextFollowUpAt&order=asc').set(admin.auth)).body.meta).toMatchObject({ total: 2, totalPages: 2 });
    expect(skill.id).toBeTruthy();
  });

  it('only Admin can access leads', async () => {
    const mainT = await createAndLogin({ roles: ['MAIN_TEACHER'] });
    const sub = await createAndLogin({ roles: ['SUB_TEACHER'] });
    const student = await createAndLogin({ roles: ['STUDENT'] });
    for (const u of [mainT, sub, student]) {
      expect((await api().get('/api/v1/leads').set(u.auth)).status).toBe(403);
      expect((await api().post('/api/v1/leads').set(u.auth).send({})).status).toBe(403);
    }
    expect((await api().get('/api/v1/leads')).status).toBe(401);
  });
});
