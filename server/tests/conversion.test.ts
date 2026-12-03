import { describe, expect, it } from 'vitest';
import { prisma } from '../src/database/prisma.js';
import {
  api,
  createAndLogin,
  createLeadSource,
  createSkill,
  createTestUser,
  enroll,
  insertBooking,
  insertDemoSlot,
  insertLead,
  istDate,
  qualifiedTeacher,
  randomPhone,
  studentProfileIdOf,
  weekdayOf,
} from './helpers.js';

const studentDetails = {
  dateOfBirth: '1998-04-04',
  city: 'Chennai',
  emergencyContacts: [{ name: 'Meena', relationship: 'Mother', phone: '9123412341' }],
};

/** A lead that attended a demo and was evaluated (with an optional Sub-Teacher recommendation). */
async function evaluatedLead(opts: { phone?: string; recommendSub?: boolean } = {}) {
  const admin = await createAndLogin({ roles: ['ADMIN'] });
  const skill = await createSkill('Bharatanatyam');
  const source = await createLeadSource('Referral');
  const main = await qualifiedTeacher(['MAIN_TEACHER'], skill.id, 'Main Teacher');
  const sub = await qualifiedTeacher(['SUB_TEACHER'], skill.id, 'Sub Teacher');
  const lead = await insertLead({ skillId: skill.id, sourceId: source.id, createdBy: admin.user.id, status: 'CONTACTED', ...(opts.phone ? { phone: opts.phone } : {}) });
  const slot = await insertDemoSlot({ skillId: skill.id, mainTeacherProfileId: main.teacherProfileId, createdBy: admin.user.id, minutesFromNow: -120 });
  const booking = await insertBooking(lead.id, slot.id, admin.user.id);
  const evalRes = await api()
    .post(`/api/v1/demo-bookings/${booking.id}/evaluation`)
    .set(main.auth)
    .send({
      evaluationStatus: 'SUITABLE',
      skillLevel: 'Beginner',
      performanceNotes: 'Good basics overall',
      recommendation: 'Join the weekend batch',
      ...(opts.recommendSub ? { recommendedSubTeacherProfileId: sub.teacherProfileId, recommendationReason: 'Weekend beginner group' } : {}),
    });
  expect(evalRes.status).toBe(201);
  return { admin, skill, main, sub, lead };
}

describe('lead conversion', () => {
  it('converts a lead: new identity + profile + enrollment; recommendation becomes a pending Module 3 recommendation', async () => {
    const { admin, lead, sub } = await evaluatedLead({ recommendSub: true });

    const res = await api().post(`/api/v1/leads/${lead.id}/convert`).set(admin.auth).send({ studentProfile: studentDetails });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ identity: 'created', enrollmentOutcome: 'created', pendingSteps: ['TEACHER_ASSIGNMENT', 'BATCH_MEMBERSHIP'] });
    expect(res.body.data.temporaryPassword).toMatch(/^.{14}$/);

    const updated = await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } });
    expect(updated).toMatchObject({ status: 'CONVERTED', convertedStudentProfileId: res.body.data.studentProfileId, convertedEnrollmentId: res.body.data.enrollmentId });
    expect(await prisma.teacherAssignment.count()).toBe(0); // no silent assignment
    const rec = await prisma.teacherRecommendation.findFirstOrThrow({ where: { enrollmentId: res.body.data.enrollmentId } });
    expect(rec).toMatchObject({ status: 'PENDING', recommendedTeacherProfileId: sub.teacherProfileId });

    const again = await api().post(`/api/v1/leads/${lead.id}/convert`).set(admin.auth).send({ studentProfile: studentDetails });
    expect(again.body.error.code).toBe('LEAD_NOT_CONVERTIBLE');
  });

  it('can assign the teacher and add the batch in the same conversion', async () => {
    const { admin, lead, skill, sub } = await evaluatedLead();
    const date = istDate(1);
    const batch = await api().post('/api/v1/batches').set(admin.auth).send({
      name: 'Weekend Beginners',
      skillId: skill.id,
      primaryTeacherProfileId: sub.teacherProfileId,
      startDate: date,
      endDate: istDate(60),
      schedules: [{ dayOfWeek: weekdayOf(date), startTime: '10:00', durationMinutes: 60 }],
    });
    expect(batch.status).toBe(201);

    const res = await api()
      .post(`/api/v1/leads/${lead.id}/convert`)
      .set(admin.auth)
      .send({ studentProfile: studentDetails, teacherProfileId: sub.teacherProfileId, batchId: batch.body.data.id });
    expect(res.status).toBe(201);
    expect(res.body.data.pendingSteps).toEqual([]);
    expect(await prisma.teacherAssignment.count({ where: { enrollmentId: res.body.data.enrollmentId, endAt: null } })).toBe(1);
    expect(await prisma.batchMembership.count({ where: { enrollmentId: res.body.data.enrollmentId, endAt: null } })).toBe(1);
  });

  it('reuses an existing identity and student profile after confirmation, without duplicates', async () => {
    const phone = randomPhone();
    const existing = await createTestUser({ roles: ['STUDENT'], phone });
    const { admin, lead, skill } = await evaluatedLead({ phone });
    const studentId = await studentProfileIdOf(existing.user.id);

    const ask = await api().post(`/api/v1/leads/${lead.id}/convert`).set(admin.auth).send({});
    expect(ask.status).toBe(409);
    expect(ask.body.error.code).toBe('EXISTING_USER_CONFIRMATION_REQUIRED');

    const res = await api().post(`/api/v1/leads/${lead.id}/convert`).set(admin.auth).send({ existingUserId: existing.user.id });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ identity: 'reused', studentProfileId: studentId, temporaryPassword: null });
    expect(await prisma.user.count({ where: { phone } })).toBe(1);
    expect(await prisma.studentProfile.count({ where: { userId: existing.user.id } })).toBe(1);
    expect(await prisma.enrollment.count({ where: { studentProfileId: studentId, skillId: skill.id } })).toBe(1);
  });

  it('reuses an active enrollment and reactivates an inactive one instead of duplicating', async () => {
    const phone = randomPhone();
    const existing = await createTestUser({ roles: ['STUDENT'], phone });
    const { admin, lead, skill } = await evaluatedLead({ phone });
    const studentId = await studentProfileIdOf(existing.user.id);
    const enrollment = await enroll(studentId, skill.id);
    await prisma.enrollment.update({ where: { id: enrollment.id }, data: { status: 'INACTIVE', inactivatedAt: new Date() } });

    const res = await api().post(`/api/v1/leads/${lead.id}/convert`).set(admin.auth).send({ existingUserId: existing.user.id });
    expect(res.body.data).toMatchObject({ enrollmentId: enrollment.id, enrollmentOutcome: 'reactivated' });
    expect(await prisma.enrollment.count({ where: { studentProfileId: studentId } })).toBe(1);
  });

  it('rolls back everything when a later step fails (unqualified teacher)', async () => {
    const { admin, lead } = await evaluatedLead();
    const outsider = await qualifiedTeacher(['SUB_TEACHER'], (await createSkill('Guitar')).id);
    const before = { users: await prisma.user.count(), profiles: await prisma.studentProfile.count(), enrollments: await prisma.enrollment.count() };

    const res = await api().post(`/api/v1/leads/${lead.id}/convert`).set(admin.auth).send({ studentProfile: studentDetails, teacherProfileId: outsider.teacherProfileId });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('TEACHER_NOT_QUALIFIED');
    expect({ users: await prisma.user.count(), profiles: await prisma.studentProfile.count(), enrollments: await prisma.enrollment.count() }).toEqual(before);
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe('DEMO_DONE');
  });

  it('requires a completed, evaluated demo and Admin rights', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const skill = await createSkill('Dance');
    const source = await createLeadSource('Walk-in');
    const fresh = await insertLead({ skillId: skill.id, sourceId: source.id, createdBy: admin.user.id, status: 'CONTACTED' });
    expect((await api().post(`/api/v1/leads/${fresh.id}/convert`).set(admin.auth).send({ studentProfile: studentDetails })).body.error.code).toBe('LEAD_NOT_CONVERTIBLE');

    const { lead, main } = await evaluatedLead();
    expect((await api().post(`/api/v1/leads/${lead.id}/convert`).set(main.auth).send({ studentProfile: studentDetails })).status).toBe(403);
  });
});
