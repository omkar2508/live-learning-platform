import { describe, expect, it } from 'vitest';
import { prisma } from '../src/database/prisma.js';
import {
  api,
  createAndLogin,
  createSkill,
  createTestUser,
  enroll,
  qualify,
  SAMPLE_PDF,
  studentProfileIdOf,
  teacherProfileIdOf,
} from './helpers.js';

/** Admin + one student enrolled in one skill + two qualified sub-teachers. */
async function arrange() {
  const admin = await createAndLogin({ roles: ['ADMIN'] });
  const skill = await createSkill('Bharatanatyam');
  const student = await createTestUser({ roles: ['STUDENT'], email: 'student@example.com' });
  const studentId = await studentProfileIdOf(student.user.id);
  const enrollment = await enroll(studentId, skill.id);
  const t1 = await createAndLogin({ roles: ['SUB_TEACHER'], fullName: 'Teacher One' });
  const t2 = await createAndLogin({ roles: ['SUB_TEACHER'], fullName: 'Teacher Two' });
  const t1Id = await teacherProfileIdOf(t1.user.id);
  const t2Id = await teacherProfileIdOf(t2.user.id);
  await qualify(t1Id, skill.id);
  await qualify(t2Id, skill.id);
  const assign = (teacherProfileId: string, auth = admin.auth, extra: Record<string, unknown> = {}) =>
    api().post(`/api/v1/enrollments/${enrollment.id}/teacher-assignments`).set(auth).send({ teacherProfileId, ...extra });
  return { admin, skill, student, studentId, enrollment, t1, t2, t1Id, t2Id, assign };
}

describe('teacher assignment', () => {
  it('assigns a qualified teacher and exposes the current assignment', async () => {
    const { enrollment, t1Id, assign, admin } = await arrange();
    const res = await assign(t1Id, admin.auth, { reason: 'Matches schedule' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ isCurrent: true, teacher: { teacherProfileId: t1Id }, reason: 'Matches schedule' });

    const current = await api().get(`/api/v1/enrollments/${enrollment.id}/teacher-assignments/current`).set(admin.auth);
    expect(current.body.data.teacher.fullName).toBe('Teacher One');
  });

  it('rejects an unqualified teacher', async () => {
    const { assign } = await arrange();
    const unqualified = await teacherProfileIdOf((await createTestUser({ roles: ['SUB_TEACHER'] })).user.id);
    const res = await assign(unqualified);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('TEACHER_NOT_QUALIFIED');
  });

  it('rejects a teacher whose qualification was removed', async () => {
    const { assign, t1Id, skill } = await arrange();
    await prisma.teacherSkill.updateMany({ where: { teacherProfileId: t1Id, skillId: skill.id }, data: { removedAt: new Date() } });
    expect((await assign(t1Id)).body.error.code).toBe('TEACHER_NOT_QUALIFIED');
  });

  it('rejects an inactive teacher', async () => {
    const { assign, t1 } = await arrange();
    await prisma.user.update({ where: { id: t1.user.id }, data: { status: 'SUSPENDED' } });
    const res = await assign(await teacherProfileIdOf(t1.user.id));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('TEACHER_INACTIVE');
  });

  it('rejects assignment to an inactive enrollment', async () => {
    const { assign, enrollment, t1Id } = await arrange();
    await prisma.enrollment.update({ where: { id: enrollment.id }, data: { status: 'INACTIVE' } });
    const res = await assign(t1Id);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ENROLLMENT_INACTIVE');
  });

  it('reassignment closes and preserves the previous assignment', async () => {
    const { assign, t1Id, t2Id, enrollment, admin } = await arrange();
    await assign(t1Id);
    expect((await assign(t1Id)).body.error.code).toBe('ALREADY_ASSIGNED');
    const res = await assign(t2Id, admin.auth, { reason: 'Timing change' });
    expect(res.status).toBe(201);

    const history = await api().get(`/api/v1/enrollments/${enrollment.id}/teacher-assignments`).set(admin.auth);
    expect(history.body.data).toHaveLength(2);
    const [latest, previous] = history.body.data;
    expect(latest).toMatchObject({ isCurrent: true, teacher: { teacherProfileId: t2Id } });
    expect(previous).toMatchObject({ isCurrent: false, teacher: { teacherProfileId: t1Id }, endReason: 'Timing change' });
    expect(previous.endAt).not.toBeNull();
    expect(await prisma.teacherAssignment.count({ where: { enrollmentId: enrollment.id, endAt: null } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: 'teacher_assignment.reassigned' } })).toBe(1);
  });

  it('the database itself forbids two open assignments for one enrollment', async () => {
    const { enrollment, t1Id, t2Id, admin } = await arrange();
    const base = { enrollmentId: enrollment.id, assignedByUserId: admin.user.id };
    await prisma.teacherAssignment.create({ data: { ...base, teacherProfileId: t1Id, openEnrollmentId: enrollment.id } });

    // Second open row: unique violation.
    await expect(
      prisma.teacherAssignment.create({ data: { ...base, teacherProfileId: t2Id, openEnrollmentId: enrollment.id } }),
    ).rejects.toThrow(/Unique constraint/);
    // "Open" row that dodges the unique slot: CHECK constraint violation.
    await expect(prisma.teacherAssignment.create({ data: { ...base, teacherProfileId: t2Id } })).rejects.toThrow(
      /open_consistency_chk/,
    );
  });

  it('concurrent assignment requests still leave exactly one open assignment', async () => {
    const { assign, t1Id, t2Id, enrollment } = await arrange();
    const results = await Promise.all([assign(t1Id), assign(t2Id), assign(t1Id), assign(t2Id)]);
    expect(results.some((r) => r.status === 201)).toBe(true);
    for (const r of results) expect([201, 409]).toContain(r.status);
    expect(await prisma.teacherAssignment.count({ where: { enrollmentId: enrollment.id, endAt: null } })).toBe(1);
  });

  it('ends an assignment once', async () => {
    const { assign, t1Id, enrollment, admin } = await arrange();
    const created = await assign(t1Id);
    const url = `/api/v1/enrollments/${enrollment.id}/teacher-assignments/${created.body.data.id}/end`;
    const ended = await api().post(url).set(admin.auth).send({ reason: 'Course paused' });
    expect(ended.status).toBe(200);
    expect(ended.body.data).toMatchObject({ isCurrent: false, endReason: 'Course paused' });
    expect((await api().post(url).set(admin.auth).send({})).body.error.code).toBe('ASSIGNMENT_ALREADY_ENDED');
    const current = await api().get(`/api/v1/enrollments/${enrollment.id}/teacher-assignments/current`).set(admin.auth);
    expect(current.body.data).toBeNull();
  });

  it('inactivating the enrollment closes its open assignment in the same transaction', async () => {
    const { assign, t1Id, enrollment, admin } = await arrange();
    await assign(t1Id);
    await api().patch(`/api/v1/enrollments/${enrollment.id}/status`).set(admin.auth).send({ status: 'INACTIVE', reason: 'Left' });
    const open = await prisma.teacherAssignment.count({ where: { enrollmentId: enrollment.id, endAt: null } });
    expect(open).toBe(0);
  });

  it('lists a teacher’s current students and history', async () => {
    const { assign, t1Id, t2Id, t1, admin } = await arrange();
    await assign(t1Id);
    const current = await api().get(`/api/v1/teachers/${t1Id}/assignments`).set(t1.auth);
    expect(current.status).toBe(200);
    expect(current.body.data).toHaveLength(1);
    expect(current.body.data[0].skill.name).toBe('Bharatanatyam');

    await assign(t2Id);
    expect((await api().get(`/api/v1/teachers/${t1Id}/assignments`).set(admin.auth)).body.data).toHaveLength(0);
    expect((await api().get(`/api/v1/teachers/${t1Id}/assignments?status=all`).set(admin.auth)).body.data).toHaveLength(1);
    // A sub-teacher cannot read another teacher's assignments.
    expect((await api().get(`/api/v1/teachers/${t2Id}/assignments`).set(t1.auth)).status).toBe(403);
  });
});

describe('Main Teacher recommendations', () => {
  it('Main Teacher cannot execute assignments but can recommend; Admin accepts', async () => {
    const { assign, t1Id, enrollment, admin } = await arrange();
    const mainT = await createAndLogin({ roles: ['MAIN_TEACHER'] });

    expect((await assign(t1Id, mainT.auth)).status).toBe(403);
    const created = await assign(t1Id);
    const endUrl = `/api/v1/enrollments/${enrollment.id}/teacher-assignments/${created.body.data.id}/end`;
    expect((await api().post(endUrl).set(mainT.auth).send({})).status).toBe(403);
    await api().post(endUrl).set(admin.auth).send({});

    const rec = await api()
      .post(`/api/v1/enrollments/${enrollment.id}/recommendations`)
      .set(mainT.auth)
      .send({ teacherProfileId: t1Id, reason: 'Great fit for beginners' });
    expect(rec.status).toBe(201);
    expect(rec.body.data.status).toBe('PENDING');
    // Recommending changed nothing.
    expect(await prisma.teacherAssignment.count({ where: { enrollmentId: enrollment.id, endAt: null } })).toBe(0);

    const accepted = await assign(t1Id, admin.auth, { recommendationId: rec.body.data.id });
    expect(accepted.status).toBe(201);
    const recs = await api().get(`/api/v1/enrollments/${enrollment.id}/recommendations`).set(admin.auth);
    expect(recs.body.data[0]).toMatchObject({ status: 'ACCEPTED', assignmentId: accepted.body.data.id });
  });

  it('Admin can dismiss; recommending an unqualified teacher is rejected; sub-teachers cannot recommend', async () => {
    const { enrollment, t1Id, admin, t1 } = await arrange();
    const mainT = await createAndLogin({ roles: ['MAIN_TEACHER'] });
    const unqualified = await teacherProfileIdOf((await createTestUser({ roles: ['SUB_TEACHER'] })).user.id);
    const url = `/api/v1/enrollments/${enrollment.id}/recommendations`;

    expect((await api().post(url).set(mainT.auth).send({ teacherProfileId: unqualified })).body.error.code).toBe('TEACHER_NOT_QUALIFIED');
    expect((await api().post(url).set(t1.auth).send({ teacherProfileId: t1Id })).status).toBe(403);

    const rec = await api().post(url).set(mainT.auth).send({ teacherProfileId: t1Id });
    const dismissed = await api().post(`${url}/${rec.body.data.id}/dismiss`).set(admin.auth).send({ note: 'Schedule clash' });
    expect(dismissed.body.data).toMatchObject({ status: 'DISMISSED', resolutionNote: 'Schedule clash' });
    expect((await api().post(`${url}/${rec.body.data.id}/dismiss`).set(mainT.auth).send({})).status).toBe(403);
  });
});

describe('Sub-Teacher access is limited to assigned students', () => {
  it('sees nothing before an assignment and only assigned fields after', async () => {
    const { assign, t1, t1Id, studentId, enrollment, admin } = await arrange();
    const other = await createTestUser({ roles: ['STUDENT'] });
    const otherId = await studentProfileIdOf(other.user.id);
    await api().post(`/api/v1/students/${studentId}/documents`).set(admin.auth).field('documentType', 'AADHAAR').attach('file', SAMPLE_PDF, 'id.pdf');

    // Before assignment: no access at all.
    expect((await api().get('/api/v1/students').set(t1.auth)).body.data).toHaveLength(0);
    expect((await api().get(`/api/v1/students/${studentId}`).set(t1.auth)).status).toBe(403);

    await assign(t1Id);

    const list = await api().get('/api/v1/students').set(t1.auth);
    expect(list.body.data.map((s: { id: string }) => s.id)).toEqual([studentId]);
    expect(list.body.data[0]).not.toHaveProperty('email');
    expect(list.body.data[0]).not.toHaveProperty('city');

    const detail = await api().get(`/api/v1/students/${studentId}`).set(t1.auth);
    expect(detail.status).toBe(200);
    expect(detail.body.data.view).toBe('assigned');
    expect(detail.body.data.emergencyContacts).toHaveLength(1);
    for (const hidden of ['email', 'location', 'guardians', 'documents', 'account']) {
      expect(detail.body.data).not.toHaveProperty(hidden);
    }
    expect((await api().get(`/api/v1/students/${studentId}/documents`).set(t1.auth)).status).toBe(403);
    expect((await api().get(`/api/v1/students/${studentId}/guardians`).set(t1.auth)).status).toBe(403);
    expect((await api().get(`/api/v1/enrollments/${enrollment.id}/teacher-assignments`).set(t1.auth)).status).toBe(200);

    // Unassigned student stays hidden.
    expect((await api().get(`/api/v1/students/${otherId}`).set(t1.auth)).status).toBe(403);
    // Sub-teachers cannot manage anything.
    expect((await api().patch(`/api/v1/students/${studentId}`).set(t1.auth).send({ fullName: 'Changed Name' })).status).toBe(403);
    expect((await assign(t1Id, t1.auth)).status).toBe(403);
  });

  it('loses access when the assignment ends', async () => {
    const { assign, t1, t1Id, t2Id, studentId } = await arrange();
    await assign(t1Id);
    expect((await api().get(`/api/v1/students/${studentId}`).set(t1.auth)).status).toBe(200);
    await assign(t2Id);
    expect((await api().get(`/api/v1/students/${studentId}`).set(t1.auth)).status).toBe(403);
  });

  it('only sees enrollments they teach, not the student’s other skills', async () => {
    const { assign, t1, t1Id, studentId } = await arrange();
    const other = await createSkill('Guitar');
    await enroll(studentId, other.id);
    await assign(t1Id);
    const res = await api().get(`/api/v1/students/${studentId}/enrollments`).set(t1.auth);
    expect(res.body.data.map((e: { skill: { name: string } }) => e.skill.name)).toEqual(['Bharatanatyam']);
  });
});
