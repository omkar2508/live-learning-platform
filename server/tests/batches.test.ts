import { describe, expect, it } from 'vitest';
import { prisma } from '../src/database/prisma.js';
import { api, createAndLogin, createSkill, createTestUser, enroll, istDate, qualifiedTeacher, studentProfileIdOf, weekdayOf } from './helpers.js';

async function arrange() {
  const admin = await createAndLogin({ roles: ['ADMIN'] });
  const skill = await createSkill('Bharatanatyam');
  const teacher = await qualifiedTeacher(['SUB_TEACHER'], skill.id, 'Primary Teacher');
  const body = (extra: Record<string, unknown> = {}) => {
    const start = istDate(1);
    return {
      name: 'Evening Beginners',
      skillId: skill.id,
      primaryTeacherProfileId: teacher.teacherProfileId,
      startDate: start,
      endDate: istDate(60),
      schedules: [{ dayOfWeek: weekdayOf(start), startTime: '18:00', durationMinutes: 60 }],
      ...extra,
    };
  };
  const createBatch = async (extra: Record<string, unknown> = {}) => {
    const res = await api().post('/api/v1/batches').set(admin.auth).send(body(extra));
    expect(res.status).toBe(201);
    return res.body.data as { id: string };
  };
  const student = async () => {
    const s = await createAndLogin({ roles: ['STUDENT'] });
    const studentId = await studentProfileIdOf(s.user.id);
    return { ...s, studentId, enrollment: await enroll(studentId, skill.id) };
  };
  return { admin, skill, teacher, body, createBatch, student };
}

describe('batches', () => {
  it('creates a batch with its first schedule and materializes sessions', async () => {
    const { admin, body } = await arrange();
    const res = await api().post('/api/v1/batches').set(admin.auth).send(body());
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'UPCOMING', name: 'Evening Beginners', primaryTeacher: { fullName: 'Primary Teacher' } });
    expect(res.body.data.upcomingSessions).toBeGreaterThanOrEqual(4);
    expect(await prisma.batchSchedule.count({ where: { batchId: res.body.data.id } })).toBe(1);
  });

  it('rejects missing end date, end before start, unqualified teacher and inactive skill', async () => {
    const { admin, body, skill } = await arrange();
    const { endDate: _omit, ...noEnd } = body();
    expect((await api().post('/api/v1/batches').set(admin.auth).send(noEnd)).status).toBe(400);
    expect((await api().post('/api/v1/batches').set(admin.auth).send(body({ endDate: istDate(0) , startDate: istDate(5) }))).status).toBe(400);
    const outsider = await createAndLogin({ roles: ['SUB_TEACHER'] });
    const outsiderId = (await prisma.teacherProfile.findUniqueOrThrow({ where: { userId: outsider.user.id } })).id;
    expect((await api().post('/api/v1/batches').set(admin.auth).send(body({ primaryTeacherProfileId: outsiderId }))).body.error.code).toBe('TEACHER_NOT_QUALIFIED');
    await prisma.skill.update({ where: { id: skill.id }, data: { status: 'INACTIVE' } });
    expect((await api().post('/api/v1/batches').set(admin.auth).send(body())).body.error.code).toBe('SKILL_INACTIVE');
  });

  it('only Admin manages batches; students see only their own batch', async () => {
    const { admin, createBatch, student, body } = await arrange();
    const mainT = await createAndLogin({ roles: ['MAIN_TEACHER'] });
    expect((await api().post('/api/v1/batches').set(mainT.auth).send(body())).status).toBe(403);
    const mine = await createBatch();
    const other = await createBatch({ name: 'Other Batch' });
    const s = await student();
    await api().post(`/api/v1/batches/${mine.id}/members`).set(admin.auth).send({ enrollmentId: s.enrollment.id });

    expect((await api().get('/api/v1/batches').set(s.auth)).body.data.map((b: { id: string }) => b.id)).toEqual([mine.id]);
    expect((await api().get(`/api/v1/batches/${other.id}`).set(s.auth)).status).toBe(403);
    expect((await api().get(`/api/v1/batches/${mine.id}/members`).set(s.auth)).status).toBe(403);
    expect((await api().get('/api/v1/batches').set(mainT.auth)).body.meta.total).toBe(2);
  });

  it('completed is terminal and closes memberships; future sessions are cancelled, not deleted', async () => {
    const { admin, createBatch, student } = await arrange();
    const batch = await createBatch();
    const s = await student();
    await api().post(`/api/v1/batches/${batch.id}/members`).set(admin.auth).send({ enrollmentId: s.enrollment.id });
    const sessions = await prisma.classSession.count({ where: { batchId: batch.id } });

    await prisma.batch.update({ where: { id: batch.id }, data: { status: 'ACTIVE' } });
    const done = await api().patch(`/api/v1/batches/${batch.id}/status`).set(admin.auth).send({ status: 'COMPLETED', reason: 'Course finished' });
    expect(done.body.data.status).toBe('COMPLETED');
    expect(await prisma.batchMembership.count({ where: { batchId: batch.id, endAt: null } })).toBe(0);
    expect(await prisma.classSession.count({ where: { batchId: batch.id } })).toBe(sessions);
    expect(await prisma.classSession.count({ where: { batchId: batch.id, status: 'SCHEDULED' } })).toBe(0);

    const reopen = await api().patch(`/api/v1/batches/${batch.id}/status`).set(admin.auth).send({ status: 'ACTIVE', reason: 'Oops' });
    expect(reopen.body.error.code).toBe('INVALID_STATUS_TRANSITION');
    expect((await api().post(`/api/v1/batches/${batch.id}/members`).set(admin.auth).send({ enrollmentId: s.enrollment.id })).body.error.code).toBe('BATCH_NOT_ACCEPTING');
  });
});

describe('batch memberships', () => {
  it('adds a valid enrollment; rejects other skills and inactive enrollments', async () => {
    const { admin, createBatch, student } = await arrange();
    const batch = await createBatch();
    const s = await student();
    const ok = await api().post(`/api/v1/batches/${batch.id}/members`).set(admin.auth).send({ enrollmentId: s.enrollment.id, reason: 'Placed after demo' });
    expect(ok.status).toBe(201);
    expect(ok.body.data).toMatchObject({ isOpen: true, student: { id: s.studentId } });

    const guitar = await createSkill('Guitar');
    const other = await enroll(s.studentId, guitar.id);
    expect((await api().post(`/api/v1/batches/${batch.id}/members`).set(admin.auth).send({ enrollmentId: other.id })).body.error.code).toBe('SKILL_MISMATCH');

    const s2 = await student();
    await prisma.enrollment.update({ where: { id: s2.enrollment.id }, data: { status: 'INACTIVE' } });
    expect((await api().post(`/api/v1/batches/${batch.id}/members`).set(admin.auth).send({ enrollmentId: s2.enrollment.id })).body.error.code).toBe('ENROLLMENT_INACTIVE');
  });

  it('prevents multiple open memberships (API, concurrency and database constraint)', async () => {
    const { admin, createBatch, student } = await arrange();
    const a = await createBatch({ name: 'Batch A' });
    const b = await createBatch({ name: 'Batch B' });
    const s = await student();

    const results = await Promise.all([a.id, b.id, a.id].map((id) => api().post(`/api/v1/batches/${id}/members`).set(admin.auth).send({ enrollmentId: s.enrollment.id })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409).every((r) => r.body.error.code === 'ALREADY_IN_BATCH')).toBe(true);
    expect(await prisma.batchMembership.count({ where: { enrollmentId: s.enrollment.id, endAt: null } })).toBe(1);

    await expect(
      prisma.batchMembership.create({ data: { enrollmentId: s.enrollment.id, batchId: b.id, assignedByUserId: admin.user.id, openEnrollmentId: s.enrollment.id } }),
    ).rejects.toThrow(/Unique constraint/);
    await expect(prisma.batchMembership.create({ data: { enrollmentId: s.enrollment.id, batchId: b.id, assignedByUserId: admin.user.id } })).rejects.toThrow(
      /batch_memberships_open_consistency_chk/,
    );
  });

  it('moving a student closes the old membership and keeps history', async () => {
    const { admin, createBatch, student } = await arrange();
    const a = await createBatch({ name: 'Batch A' });
    const b = await createBatch({ name: 'Batch B' });
    const s = await student();
    const first = await api().post(`/api/v1/batches/${a.id}/members`).set(admin.auth).send({ enrollmentId: s.enrollment.id });

    const moved = await api().patch(`/api/v1/batch-memberships/${first.body.data.id}`).set(admin.auth).send({ batchId: b.id, reason: 'Timing suits better' });
    expect(moved.status).toBe(200);
    expect(moved.body.data.batch.id).toBe(b.id);

    const history = await api().get(`/api/v1/enrollments/${s.enrollment.id}/batch-history`).set(admin.auth);
    expect(history.body.data.map((m: { batch: { name: string }; isOpen: boolean }) => [m.batch.name, m.isOpen])).toEqual([
      ['Batch B', true],
      ['Batch A', false],
    ]);
    const aMembers = await api().get(`/api/v1/batches/${a.id}/members?status=all`).set(admin.auth);
    expect(aMembers.body.data[0].endReason).toMatch(/Moved to "Batch B"/);

    const closed = await api().patch(`/api/v1/batch-memberships/${moved.body.data.id}/close`).set(admin.auth).send({ reason: 'Paused classes' });
    expect(closed.body.data.isOpen).toBe(false);
    expect(await prisma.batchMembership.count({ where: { enrollmentId: s.enrollment.id } })).toBe(2);
  });

  it('inactivating an enrollment closes its open membership', async () => {
    const { admin, createBatch, student } = await arrange();
    const batch = await createBatch();
    const s = await student();
    await api().post(`/api/v1/batches/${batch.id}/members`).set(admin.auth).send({ enrollmentId: s.enrollment.id });
    await api().patch(`/api/v1/enrollments/${s.enrollment.id}/status`).set(admin.auth).send({ status: 'INACTIVE', reason: 'Left' });
    expect(await prisma.batchMembership.count({ where: { enrollmentId: s.enrollment.id, endAt: null } })).toBe(0);
  });
});

describe('preferred substitutes', () => {
  it('adds a qualified teacher, rejects unqualified/duplicate/primary, and removes softly', async () => {
    const { admin, createBatch, skill, teacher } = await arrange();
    const batch = await createBatch();
    const sub = await qualifiedTeacher(['SUB_TEACHER'], skill.id, 'Backup Teacher');
    const outsider = await qualifiedTeacher(['SUB_TEACHER'], (await createSkill('Guitar')).id);

    const added = await api().post(`/api/v1/batches/${batch.id}/substitutes`).set(admin.auth).send({ teacherProfileId: sub.teacherProfileId });
    expect(added.status).toBe(201);
    expect((await api().post(`/api/v1/batches/${batch.id}/substitutes`).set(admin.auth).send({ teacherProfileId: sub.teacherProfileId })).status).toBe(409);
    expect((await api().post(`/api/v1/batches/${batch.id}/substitutes`).set(admin.auth).send({ teacherProfileId: outsider.teacherProfileId })).body.error.code).toBe('TEACHER_NOT_QUALIFIED');
    expect((await api().post(`/api/v1/batches/${batch.id}/substitutes`).set(admin.auth).send({ teacherProfileId: teacher.teacherProfileId })).status).toBe(400);

    await api().delete(`/api/v1/batches/${batch.id}/substitutes/${added.body.data.id}`).set(admin.auth);
    const list = await api().get(`/api/v1/batches/${batch.id}/substitutes`).set(admin.auth);
    expect(list.body.data).toEqual([expect.objectContaining({ fullName: 'Backup Teacher', active: false })]);
    // The primary teacher never changes because a substitute exists.
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: batch.id } })).primaryTeacherProfileId).toBe(teacher.teacherProfileId);
  });
});
