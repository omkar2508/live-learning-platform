import { describe, expect, it } from 'vitest';
import { prisma } from '../src/database/prisma.js';
import {
  api,
  createAndLogin,
  createLeadSource,
  createSkill,
  insertBooking,
  insertDemoSlot,
  insertLead,
  istDate,
  qualifiedTeacher,
} from './helpers.js';

async function arrange() {
  const admin = await createAndLogin({ roles: ['ADMIN'] });
  const skill = await createSkill('Bharatanatyam');
  const source = await createLeadSource('Website');
  const main = await qualifiedTeacher(['MAIN_TEACHER'], skill.id, 'Lakshmi Main');
  const lead = (status: 'NEW' | 'CONTACTED' = 'CONTACTED') => insertLead({ skillId: skill.id, sourceId: source.id, createdBy: admin.user.id, status });
  return { admin, skill, source, main, lead };
}

const slotBody = (skillId: string, teacherId: string, extra: Record<string, unknown> = {}) => ({
  skillId,
  mainTeacherProfileId: teacherId,
  date: istDate(3),
  startTime: '17:00',
  durationMinutes: 60,
  mode: 'GROUP',
  capacity: 3,
  ...extra,
});

describe('demo slots', () => {
  it('creates a valid slot in the school time zone', async () => {
    const { admin, skill, main } = await arrange();
    const res = await api().post('/api/v1/demo-slots').set(admin.auth).send(slotBody(skill.id, main.teacherProfileId));
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ localStartTime: '17:00', timezone: 'Asia/Kolkata', capacity: 3, available: 3, status: 'SCHEDULED' });
    // 17:00 IST = 11:30 UTC
    expect(new Date(res.body.data.scheduledStartAt).toISOString()).toBe(`${istDate(3)}T11:30:00.000Z`);
  });

  it('rejects an unqualified Main Teacher and a Sub-Teacher', async () => {
    const { admin, skill } = await arrange();
    const unqualified = await createAndLogin({ roles: ['MAIN_TEACHER'] });
    const unqualifiedId = (await prisma.teacherProfile.findUniqueOrThrow({ where: { userId: unqualified.user.id } })).id;
    const sub = await qualifiedTeacher(['SUB_TEACHER'], skill.id);
    expect((await api().post('/api/v1/demo-slots').set(admin.auth).send(slotBody(skill.id, unqualifiedId))).body.error.code).toBe('TEACHER_NOT_QUALIFIED');
    expect((await api().post('/api/v1/demo-slots').set(admin.auth).send(slotBody(skill.id, sub.teacherProfileId))).body.error.code).toBe('TEACHER_NOT_MAIN');
  });

  it('enforces one-to-one capacity, positive capacity and future times', async () => {
    const { admin, skill, main } = await arrange();
    expect((await api().post('/api/v1/demo-slots').set(admin.auth).send(slotBody(skill.id, main.teacherProfileId, { mode: 'ONE_TO_ONE', capacity: 2 }))).status).toBe(400);
    expect((await api().post('/api/v1/demo-slots').set(admin.auth).send(slotBody(skill.id, main.teacherProfileId, { capacity: 0 }))).status).toBe(400);
    expect((await api().post('/api/v1/demo-slots').set(admin.auth).send(slotBody(skill.id, main.teacherProfileId, { date: istDate(-1) }))).status).toBe(400);
    // The database refuses a one-to-one slot with capacity 2 even if code is bypassed.
    await expect(
      prisma.demoSlot.create({ data: { skillId: skill.id, mainTeacherProfileId: main.teacherProfileId, scheduledStartAt: new Date(Date.now() + 86_400_000), durationMinutes: 60, capacity: 2, mode: 'ONE_TO_ONE', timezone: 'UTC', createdByUserId: admin.user.id } }),
    ).rejects.toThrow(/demo_slots_capacity_chk/);
  });

  it('prevents a Main Teacher being double-booked', async () => {
    const { admin, skill, main } = await arrange();
    await api().post('/api/v1/demo-slots').set(admin.auth).send(slotBody(skill.id, main.teacherProfileId));
    const clash = await api().post('/api/v1/demo-slots').set(admin.auth).send(slotBody(skill.id, main.teacherProfileId, { startTime: '17:30' }));
    expect(clash.body.error.code).toBe('SCHEDULE_CONFLICT');
  });

  it('Main Teachers only see their own slots and cannot manage slots', async () => {
    const { admin, skill, main } = await arrange();
    const other = await qualifiedTeacher(['MAIN_TEACHER'], skill.id);
    const mine = await insertDemoSlot({ skillId: skill.id, mainTeacherProfileId: main.teacherProfileId, createdBy: admin.user.id, minutesFromNow: 600 });
    const theirs = await insertDemoSlot({ skillId: skill.id, mainTeacherProfileId: other.teacherProfileId, createdBy: admin.user.id, minutesFromNow: 900 });

    const list = await api().get('/api/v1/demo-slots').set(main.auth);
    expect(list.body.data.map((s: { id: string }) => s.id)).toEqual([mine.id]);
    expect((await api().get(`/api/v1/demo-slots/${theirs.id}`).set(main.auth)).status).toBe(403);
    expect((await api().post('/api/v1/demo-slots').set(main.auth).send(slotBody(skill.id, main.teacherProfileId))).status).toBe(403);
    const sub = await createAndLogin({ roles: ['SUB_TEACHER'] });
    expect((await api().get('/api/v1/demo-slots').set(sub.auth)).status).toBe(403);
  });
});

describe('demo bookings', () => {
  it('books a lead, moves it to DEMO_BOOKED and prevents duplicate bookings', async () => {
    const { admin, skill, main, lead } = await arrange();
    const slot = await insertDemoSlot({ skillId: skill.id, mainTeacherProfileId: main.teacherProfileId, createdBy: admin.user.id, minutesFromNow: 600, capacity: 3, mode: 'GROUP' });
    const l = await lead();

    const res = await api().post('/api/v1/demo-bookings').set(admin.auth).send({ leadId: l.id, demoSlotId: slot.id });
    expect(res.status).toBe(201);
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: l.id } })).status).toBe('DEMO_BOOKED');

    const dup = await api().post('/api/v1/demo-bookings').set(admin.auth).send({ leadId: l.id, demoSlotId: slot.id });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('DUPLICATE_BOOKING');
    // DB backstop: active_key unique.
    await expect(prisma.demoBooking.create({ data: { leadId: l.id, demoSlotId: slot.id, bookedByUserId: admin.user.id, activeKey: `${slot.id}:${l.id}` } })).rejects.toThrow(/Unique constraint/);
  });

  it('enforces one-to-one capacity and never overbooks under concurrent requests', async () => {
    const { admin, skill, main, lead } = await arrange();
    const slot = await insertDemoSlot({ skillId: skill.id, mainTeacherProfileId: main.teacherProfileId, createdBy: admin.user.id, minutesFromNow: 600, capacity: 2, mode: 'GROUP' });
    const leads = await Promise.all([lead(), lead(), lead(), lead(), lead()]);

    const results = await Promise.all(leads.map((l) => api().post('/api/v1/demo-bookings').set(admin.auth).send({ leadId: l.id, demoSlotId: slot.id })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    expect(results.filter((r) => r.status === 409).every((r) => r.body.error.code === 'SLOT_FULL')).toBe(true);
    expect(await prisma.demoBooking.count({ where: { demoSlotId: slot.id } })).toBe(2);

    const oneToOne = await insertDemoSlot({ skillId: skill.id, mainTeacherProfileId: main.teacherProfileId, createdBy: admin.user.id, minutesFromNow: 2000 });
    const [a, b] = await Promise.all([lead(), lead()]);
    expect((await api().post('/api/v1/demo-bookings').set(admin.auth).send({ leadId: a.id, demoSlotId: oneToOne.id })).status).toBe(201);
    expect((await api().post('/api/v1/demo-bookings').set(admin.auth).send({ leadId: b.id, demoSlotId: oneToOne.id })).body.error.code).toBe('SLOT_FULL');
  });

  it('refuses bookings into cancelled slots; cancelling a slot cancels bookings and reverts leads', async () => {
    const { admin, skill, main, lead } = await arrange();
    const slot = await insertDemoSlot({ skillId: skill.id, mainTeacherProfileId: main.teacherProfileId, createdBy: admin.user.id, minutesFromNow: 600, capacity: 3, mode: 'GROUP' });
    const booked = await lead();
    await api().post('/api/v1/demo-bookings').set(admin.auth).send({ leadId: booked.id, demoSlotId: slot.id });

    const cancel = await api().patch(`/api/v1/demo-slots/${slot.id}/status`).set(admin.auth).send({ status: 'CANCELLED', reason: 'Teacher unwell' });
    expect(cancel.body.data.status).toBe('CANCELLED');
    const booking = await prisma.demoBooking.findFirstOrThrow({ where: { leadId: booked.id } });
    expect(booking).toMatchObject({ status: 'CANCELLED', activeKey: null });
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: booked.id } })).status).toBe('CONTACTED');

    const late = await api().post('/api/v1/demo-bookings').set(admin.auth).send({ leadId: (await lead()).id, demoSlotId: slot.id });
    expect(late.body.error.code).toBe('SLOT_NOT_BOOKABLE');
  });

  it('rejects booking a lead into a slot for a different skill', async () => {
    const { admin, main, lead } = await arrange();
    const guitar = await createSkill('Guitar');
    await prisma.teacherSkill.create({ data: { teacherProfileId: main.teacherProfileId, skillId: guitar.id } });
    const slot = await insertDemoSlot({ skillId: guitar.id, mainTeacherProfileId: main.teacherProfileId, createdBy: admin.user.id, minutesFromNow: 600 });
    const res = await api().post('/api/v1/demo-bookings').set(admin.auth).send({ leadId: (await lead()).id, demoSlotId: slot.id });
    expect(res.body.error.code).toBe('SKILL_MISMATCH');
  });

  it('students and Main Teachers cannot book demos', async () => {
    const { admin, skill, main, lead } = await arrange();
    const student = await createAndLogin({ roles: ['STUDENT'] });
    const slot = await insertDemoSlot({ skillId: skill.id, mainTeacherProfileId: main.teacherProfileId, createdBy: admin.user.id, minutesFromNow: 600 });
    const l = await lead();
    expect((await api().post('/api/v1/demo-bookings').set(student.auth).send({ leadId: l.id, demoSlotId: slot.id })).status).toBe(403);
    expect((await api().post('/api/v1/demo-bookings').set(main.auth).send({ leadId: l.id, demoSlotId: slot.id })).status).toBe(403);
  });
});

describe('demo evaluation', () => {
  async function pastBooking() {
    const ctx = await arrange();
    const slot = await insertDemoSlot({ skillId: ctx.skill.id, mainTeacherProfileId: ctx.main.teacherProfileId, createdBy: ctx.admin.user.id, minutesFromNow: -90 });
    const l = await ctx.lead();
    const booking = await insertBooking(l.id, slot.id, ctx.admin.user.id);
    return { ...ctx, slot, l, booking };
  }
  const evaluation = (extra: Record<string, unknown> = {}) => ({
    evaluationStatus: 'SUITABLE',
    skillLevel: 'Beginner with basic adavus',
    performanceNotes: 'Good rhythm, needs posture work',
    recommendation: 'Start in the beginner group',
    ...extra,
  });

  it('the conducting Main Teacher evaluates; booking → ATTENDED, lead → DEMO_DONE; recommendation creates no assignment', async () => {
    const { main, booking, l, skill } = await pastBooking();
    const sub = await qualifiedTeacher(['SUB_TEACHER'], skill.id, 'Priya Sub');
    const assignmentsBefore = await prisma.teacherAssignment.count();

    const res = await api()
      .post(`/api/v1/demo-bookings/${booking.id}/evaluation`)
      .set(main.auth)
      .send(evaluation({ recommendedSubTeacherProfileId: sub.teacherProfileId, recommendationReason: 'Teaches beginners on weekends' }));
    expect(res.status).toBe(201);
    expect(res.body.data.recommendedSubTeacher).toMatchObject({ fullName: 'Priya Sub' });
    expect((await prisma.demoBooking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe('ATTENDED');
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: l.id } })).status).toBe('DEMO_DONE');
    expect(await prisma.teacherAssignment.count()).toBe(assignmentsBefore);
    expect(await prisma.teacherRecommendation.count()).toBe(0);

    // Immutable: a second evaluation is refused.
    expect((await api().post(`/api/v1/demo-bookings/${booking.id}/evaluation`).set(main.auth).send(evaluation())).body.error.code).toBe('EVALUATION_EXISTS');
  });

  it('Sub-Teachers, Admins, other Main Teachers and students cannot evaluate', async () => {
    const { admin, skill, booking } = await pastBooking();
    const sub = await qualifiedTeacher(['SUB_TEACHER'], skill.id);
    const otherMain = await qualifiedTeacher(['MAIN_TEACHER'], skill.id);
    const student = await createAndLogin({ roles: ['STUDENT'] });
    for (const u of [sub, admin, student]) {
      expect((await api().post(`/api/v1/demo-bookings/${booking.id}/evaluation`).set(u.auth).send(evaluation())).status).toBe(403);
    }
    expect((await api().post(`/api/v1/demo-bookings/${booking.id}/evaluation`).set(otherMain.auth).send(evaluation())).status).toBe(403);
    expect(await prisma.demoEvaluation.count()).toBe(0);
  });

  it('cannot evaluate before the demo, an absent lead, or recommend a Main Teacher', async () => {
    const { admin, skill, main, lead, booking } = await pastBooking();
    const future = await insertDemoSlot({ skillId: skill.id, mainTeacherProfileId: main.teacherProfileId, createdBy: admin.user.id, minutesFromNow: 600 });
    const fl = await lead();
    const fb = await insertBooking(fl.id, future.id, admin.user.id);
    expect((await api().post(`/api/v1/demo-bookings/${fb.id}/evaluation`).set(main.auth).send(evaluation())).body.error.code).toBe('EVALUATION_NOT_ALLOWED');

    const otherMain = await qualifiedTeacher(['MAIN_TEACHER'], skill.id);
    const bad = await api().post(`/api/v1/demo-bookings/${booking.id}/evaluation`).set(main.auth).send(evaluation({ recommendedSubTeacherProfileId: otherMain.teacherProfileId, recommendationReason: 'Strong' }));
    expect(bad.status).toBe(400);

    await api().patch(`/api/v1/demo-bookings/${booking.id}`).set(main.auth).send({ status: 'ABSENT' });
    expect((await api().post(`/api/v1/demo-bookings/${booking.id}/evaluation`).set(main.auth).send(evaluation())).body.error.code).toBe('EVALUATION_NOT_ALLOWED');
  });
});
