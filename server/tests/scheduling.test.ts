import { describe, expect, it } from 'vitest';
import { prisma } from '../src/database/prisma.js';
import { generateForBatch, generateForSchedule } from '../src/modules/scheduling/session-generation.service.js';
import { api, createAndLogin, createSkill, enroll, istDate, qualifiedTeacher, studentProfileIdOf, weekdayOf } from './helpers.js';

async function arrange(opts: { endOffset?: number; skillName?: string } = {}) {
  const admin = await createAndLogin({ roles: ['ADMIN'] });
  const skill = await createSkill(opts.skillName ?? 'Bharatanatyam');
  const primary = await qualifiedTeacher(['SUB_TEACHER'], skill.id, 'Primary Teacher');
  const start = istDate(1);
  const res = await api().post('/api/v1/batches').set(admin.auth).send({
    name: 'Morning Batch',
    skillId: skill.id,
    primaryTeacherProfileId: primary.teacherProfileId,
    startDate: start,
    endDate: istDate(opts.endOffset ?? 60),
    schedules: [{ dayOfWeek: weekdayOf(start), startTime: '07:00', durationMinutes: 60 }],
  });
  expect(res.status).toBe(201);
  const batchId = res.body.data.id as string;
  const member = async () => {
    const s = await createAndLogin({ roles: ['STUDENT'] });
    const studentId = await studentProfileIdOf(s.user.id);
    const enrollment = await enroll(studentId, skill.id);
    await api().post(`/api/v1/batches/${batchId}/members`).set(admin.auth).send({ enrollmentId: enrollment.id });
    return { ...s, studentId, enrollment };
  };
  const sessions = () => prisma.classSession.findMany({ where: { batchId }, orderBy: { scheduledStartAt: 'asc' } });
  return { admin, skill, primary, batchId, member, sessions, start };
}

describe('recurring schedules and session generation', () => {
  it('generates weekly sessions at the local time, idempotently', async () => {
    const { batchId, sessions, start } = await arrange();
    const rows = await sessions();
    expect(rows.length).toBeGreaterThanOrEqual(4);
    expect(rows.length).toBeLessThanOrEqual(6);
    // 07:00 IST = 01:30 UTC, always on the schedule's weekday.
    expect(rows[0]!.scheduledStartAt.toISOString()).toBe(`${start}T01:30:00.000Z`);
    for (const r of rows) {
      expect(r.scheduledStartAt.toISOString().slice(11)).toBe('01:30:00.000Z');
      expect(r.scheduledEndAt.getTime() - r.scheduledStartAt.getTime()).toBe(60 * 60_000);
    }
    expect(await generateForBatch(prisma, batchId)).toBe(0);
    expect(await generateForBatch(prisma, batchId)).toBe(0);
    expect((await sessions()).length).toBe(rows.length);
  });

  it('never generates after the batch end date', async () => {
    const { sessions } = await arrange({ endOffset: 9 });
    const rows = await sessions();
    expect(rows.length).toBe(2); // start day and one week later; the end date is day 9
    expect(rows.every((r) => r.scheduledStartAt.toISOString().slice(0, 10) <= istDate(9))).toBe(true);
  });

  it('handles daylight-saving changes for schedules in DST zones', async () => {
    const { skill, primary, admin } = await arrange();
    const batch = await prisma.batch.create({
      data: { name: 'NY', skillId: skill.id, primaryTeacherProfileId: primary.teacherProfileId, startDate: new Date('2026-02-23'), endDate: new Date('2026-03-20'), status: 'ACTIVE', createdByUserId: admin.user.id },
    });
    const schedule = await prisma.batchSchedule.create({
      data: { batchId: batch.id, dayOfWeek: 1, startTime: '18:00', durationMinutes: 60, timezone: 'America/New_York', effectiveFrom: new Date('2026-02-23'), createdByUserId: admin.user.id },
    });
    await generateForSchedule(prisma, schedule, batch, { now: new Date('2026-03-01T00:00:00Z'), horizonDays: 20 });
    const rows = await prisma.classSession.findMany({ where: { batchId: batch.id }, orderBy: { scheduledStartAt: 'asc' } });
    expect(rows.map((r) => r.scheduledStartAt.toISOString())).toEqual(['2026-03-02T23:00:00.000Z', '2026-03-09T22:00:00.000Z', '2026-03-16T22:00:00.000Z']);
  });

  it('rejects 90-minute (and other non 60/120) schedules, in the API and the database', async () => {
    const { admin, batchId, start } = await arrange();
    for (const durationMinutes of [90, 45, 30]) {
      const res = await api().post(`/api/v1/batches/${batchId}/schedules`).set(admin.auth).send({ dayOfWeek: (weekdayOf(start) % 7) + 1, startTime: '09:00', durationMinutes });
      expect(res.status).toBe(400);
    }
    await expect(
      prisma.batchSchedule.create({ data: { batchId, dayOfWeek: 2, startTime: '09:00', durationMinutes: 90, timezone: 'Asia/Kolkata', effectiveFrom: new Date(), createdByUserId: admin.user.id } }),
    ).rejects.toThrow(/batch_schedules_duration_chk/);
  });

  it('a schedule change ends the old version, keeps its sessions (cancelled) and generates new ones', async () => {
    const { admin, batchId, sessions, start } = await arrange();
    const before = await sessions();
    const old = await prisma.batchSchedule.findFirstOrThrow({ where: { batchId } });

    const res = await api().patch(`/api/v1/batch-schedules/${old.id}`).set(admin.auth).send({ startTime: '08:00', effectiveFrom: start, reason: 'Teacher availability' });
    expect(res.status).toBe(200);
    expect(res.body.data.previous).toMatchObject({ status: 'ENDED', replacedById: res.body.data.schedule.id });
    expect(res.body.data.sessionsCancelled).toBe(before.length);

    const after = await sessions();
    const oldRows = after.filter((s) => s.batchScheduleId === old.id);
    expect(oldRows).toHaveLength(before.length); // nothing deleted or rewritten
    expect(oldRows.every((s) => s.status === 'CANCELLED' && s.statusReason?.startsWith('Schedule changed'))).toBe(true);
    const fresh = after.filter((s) => s.batchScheduleId === res.body.data.schedule.id);
    expect(fresh.length).toBe(before.length);
    expect(fresh.every((s) => s.scheduledStartAt.toISOString().slice(11) === '02:30:00.000Z')).toBe(true); // 08:00 IST
    expect(await prisma.batchSchedule.count({ where: { batchId } })).toBe(2);
  });

  it('rejects overlapping schedules within a batch', async () => {
    const { admin, batchId, start } = await arrange();
    const res = await api().post(`/api/v1/batches/${batchId}/schedules`).set(admin.auth).send({ dayOfWeek: weekdayOf(start), startTime: '07:30', durationMinutes: 60 });
    expect(res.body.error.code).toBe('SCHEDULE_CONFLICT');
  });
});

describe('class sessions', () => {
  it('assigns a qualified substitute, keeps the scheduled teacher and history; rejects an unqualified one', async () => {
    const { admin, skill, primary, sessions } = await arrange();
    const [first] = await sessions();
    const sub = await qualifiedTeacher(['SUB_TEACHER'], skill.id, 'Stand-in');
    const outsider = await qualifiedTeacher(['SUB_TEACHER'], (await createSkill('Guitar')).id);

    const res = await api().post(`/api/v1/class-sessions/${first!.id}/substitute`).set(admin.auth).send({ teacherProfileId: sub.teacherProfileId, reason: 'Primary on leave' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ isSubstituted: true, actualTeacher: { fullName: 'Stand-in' }, scheduledTeacher: { teacherProfileId: primary.teacherProfileId } });
    const detail = await api().get(`/api/v1/class-sessions/${first!.id}`).set(admin.auth);
    expect(detail.body.data.teacherHistory).toEqual([expect.objectContaining({ to: expect.objectContaining({ fullName: 'Stand-in' }), reason: 'Primary on leave' })]);
    expect((await api().post(`/api/v1/class-sessions/${first!.id}/substitute`).set(admin.auth).send({ teacherProfileId: outsider.teacherProfileId })).body.error.code).toBe('TEACHER_NOT_QUALIFIED');
  });

  it('creates a make-up session with an explicit roster only', async () => {
    const { admin, batchId, member, primary } = await arrange();
    const a = await member();
    await member();
    const res = await api().post(`/api/v1/batches/${batchId}/make-up-sessions`).set(admin.auth).send({
      date: istDate(4),
      startTime: '16:00',
      durationMinutes: 120,
      teacherProfileId: primary.teacherProfileId,
      enrollmentIds: [a.enrollment.id],
      reason: 'Missed class',
    });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ sessionType: 'MAKE_UP', studentCount: 1, durationMinutes: 120 });
    const detail = await api().get(`/api/v1/class-sessions/${res.body.data.id}`).set(admin.auth);
    expect(detail.body.data.roster.map((r: { enrollmentId: string }) => r.enrollmentId)).toEqual([a.enrollment.id]);
    // The recurring schedule is untouched.
    expect(await prisma.batchSchedule.count({ where: { batchId } })).toBe(1);

    const outsider = await createAndLogin({ roles: ['STUDENT'] });
    const foreign = await enroll(await studentProfileIdOf(outsider.user.id), (await prisma.batch.findUniqueOrThrow({ where: { id: batchId } })).skillId);
    const bad = await api().post(`/api/v1/batches/${batchId}/make-up-sessions`).set(admin.auth).send({ date: istDate(4), startTime: '18:00', durationMinutes: 60, teacherProfileId: primary.teacherProfileId, enrollmentIds: [foreign.id] });
    expect(bad.status).toBe(409);
    const ninety = await api().post(`/api/v1/batches/${batchId}/make-up-sessions`).set(admin.auth).send({ date: istDate(4), startTime: '18:00', durationMinutes: 90, teacherProfileId: primary.teacherProfileId, enrollmentIds: [a.enrollment.id] });
    expect(ninety.status).toBe(400);
  });

  it('rescheduling keeps the original session and links the new one; students cannot reschedule', async () => {
    const { admin, sessions, member } = await arrange();
    const student = await member();
    const [first] = await sessions();
    expect((await api().post(`/api/v1/class-sessions/${first!.id}/reschedule`).set(student.auth).send({ date: istDate(3), startTime: '09:00', reason: 'Can I move?' })).status).toBe(403);

    const res = await api().post(`/api/v1/class-sessions/${first!.id}/reschedule`).set(admin.auth).send({ date: istDate(3), startTime: '09:00', reason: 'Hall unavailable' });
    expect(res.status).toBe(201);
    expect(res.body.data.original).toMatchObject({ id: first!.id, status: 'RESCHEDULED', statusReason: 'Hall unavailable' });
    expect(res.body.data.session).toMatchObject({ originalSessionId: first!.id, status: 'SCHEDULED', localStartTime: '09:00' });
    const original = await prisma.classSession.findUniqueOrThrow({ where: { id: first!.id } });
    expect(original.scheduledStartAt).toEqual(first!.scheduledStartAt);
    expect((await api().post(`/api/v1/class-sessions/${first!.id}/cancel`).set(admin.auth).send({ reason: 'Again' })).body.error.code).toBe('SESSION_NOT_SCHEDULED');
  });

  it('cancels with reason and actor; the session is kept', async () => {
    const { admin, sessions } = await arrange();
    const [first] = await sessions();
    const res = await api().post(`/api/v1/class-sessions/${first!.id}/cancel`).set(admin.auth).send({ reason: 'Public holiday' });
    expect(res.body.data).toMatchObject({ status: 'CANCELLED', statusReason: 'Public holiday' });
    const row = await prisma.classSession.findUniqueOrThrow({ where: { id: first!.id } });
    expect(row.statusChangedByUserId).toBe(admin.user.id);
  });

  it('session-scoped substitute access: roster names only, nothing beyond that session', async () => {
    const { admin, skill, sessions, member, batchId } = await arrange();
    const student = await member();
    const [first, second] = await sessions();
    const sub = await qualifiedTeacher(['SUB_TEACHER'], skill.id, 'Ad-hoc');
    await api().post(`/api/v1/class-sessions/${first!.id}/substitute`).set(admin.auth).send({ teacherProfileId: sub.teacherProfileId });

    const detail = await api().get(`/api/v1/class-sessions/${first!.id}`).set(sub.auth);
    expect(detail.status).toBe(200);
    expect(detail.body.data.access).toBe('substitute');
    expect(detail.body.data.roster).toEqual([expect.objectContaining({ studentName: expect.any(String), skill: 'Bharatanatyam' })]);
    expect(detail.body.data.roster[0]).not.toHaveProperty('phone');
    expect(detail.body.data.roster[0]).not.toHaveProperty('studentProfileId');

    expect((await api().get(`/api/v1/class-sessions/${second!.id}`).set(sub.auth)).status).toBe(403);
    expect((await api().get(`/api/v1/students/${student.studentId}`).set(sub.auth)).status).toBe(403);
    expect((await api().get(`/api/v1/batches/${batchId}`).set(sub.auth)).status).toBe(403);
    const list = await api().get(`/api/v1/class-sessions?from=${new Date().toISOString()}&to=${new Date(Date.now() + 60 * 86_400_000).toISOString()}`).set(sub.auth);
    expect(list.body.data.map((s: { id: string }) => s.id)).toEqual([first!.id]);
  });

  it('meeting links are released only through Join, to authorized users, inside the window', async () => {
    const { admin, sessions, member } = await arrange();
    const student = await member();
    const outsider = await createAndLogin({ roles: ['STUDENT'] });
    const [first] = await sessions();
    await api().patch(`/api/v1/class-sessions/${first!.id}/meeting`).set(admin.auth).send({ meetingProvider: 'GOOGLE_MEET', meetingUrl: 'https://meet.google.com/abc-defg-hij' });

    const asStudent = await api().get(`/api/v1/class-sessions/${first!.id}`).set(student.auth);
    expect(asStudent.body.data.hasMeetingLink).toBe(true);
    expect(asStudent.body.data).not.toHaveProperty('meetingUrl');
    expect(asStudent.body.data).not.toHaveProperty('roster');

    const early = await api().post(`/api/v1/class-sessions/${first!.id}/join`).set(student.auth);
    expect(early.body.error.code).toBe('JOIN_NOT_AVAILABLE');
    expect((await api().post(`/api/v1/class-sessions/${first!.id}/join`).set(outsider.auth)).status).toBe(403);
    expect((await api().get(`/api/v1/class-sessions/${first!.id}`).set(outsider.auth)).status).toBe(403);

    // Move the session into the join window.
    const soon = new Date(Date.now() + 5 * 60_000);
    await prisma.classSession.update({ where: { id: first!.id }, data: { scheduledStartAt: soon, scheduledEndAt: new Date(soon.getTime() + 3_600_000) } });
    const join = await api().post(`/api/v1/class-sessions/${first!.id}/join`).set(student.auth);
    expect(join.status).toBe(200);
    expect(join.body.data.meetingUrl).toBe('https://meet.google.com/abc-defg-hij');
    expect((await api().patch(`/api/v1/class-sessions/${first!.id}/meeting`).set(admin.auth).send({ meetingProvider: 'ZOOM', meetingUrl: 'http://insecure.example' })).status).toBe(400);
  });

  it('students list only their own sessions', async () => {
    const { member } = await arrange();
    const student = await member();
    const other = await arrange({ skillName: 'Guitar' });
    const range = `from=${new Date().toISOString()}&to=${new Date(Date.now() + 60 * 86_400_000).toISOString()}`;
    const mine = await api().get(`/api/v1/class-sessions?${range}`).set(student.auth);
    expect(mine.body.data.length).toBeGreaterThan(0);
    expect(mine.body.data.every((s: { batch: { id: string } }) => s.batch.id !== other.batchId)).toBe(true);
  });
});

describe('background scheduler', () => {
  it('advances batch statuses and extends the horizon idempotently', async () => {
    const { runSchedulerTick } = await import('../src/jobs/scheduler.js');
    const { batchId, admin, skill, primary } = await arrange();
    const started = await prisma.batch.create({
      data: { name: 'Started yesterday', skillId: skill.id, primaryTeacherProfileId: primary.teacherProfileId, startDate: new Date(`${istDate(-1)}T00:00:00Z`), endDate: new Date(`${istDate(30)}T00:00:00Z`), status: 'UPCOMING', createdByUserId: admin.user.id },
    });
    await prisma.classSession.deleteMany({ where: { batchId } });

    const first = await runSchedulerTick();
    expect(first).toMatchObject({ activated: 1 });
    expect(first!.sessionsGenerated).toBeGreaterThan(0);
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: started.id } })).status).toBe('ACTIVE');

    const second = await runSchedulerTick();
    expect(second).toMatchObject({ activated: 0, completed: 0, sessionsGenerated: 0 });
  });
});
