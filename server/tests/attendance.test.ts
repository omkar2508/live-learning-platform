import { describe, expect, it } from 'vitest';
import { prisma } from '../src/database/prisma.js';
import { materializeUpcomingRosters } from '../src/modules/attendance/attendance.service.js';
import { unitsForDuration } from '../src/modules/packages/package.rules.js';
import { api, arrangeClassroom, createAndLogin, istDate, ledgerBalance, qualifiedTeacher } from './helpers.js';

type Started = Awaited<ReturnType<typeof startedClass>>;

const mark = (auth: Record<string, string>, sessionId: string, entries: unknown[]) => api().put(`/api/v1/class-sessions/${sessionId}/attendance`).set(auth).send({ entries });
const finalize = (auth: Record<string, string>, sessionId: string, overrides: unknown[] = []) => api().post(`/api/v1/class-sessions/${sessionId}/attendance/finalize`).set(auth).send({ overrides });
const rowsOf = (sessionId: string) => prisma.attendance.findMany({ where: { classSessionId: sessionId } });

/** A started class (2h ago) with N students who each have an active 8-unit package. */
async function startedClass(n = 2, opts: { duration?: 60 | 120; minutesAgo?: number } = {}) {
  const room = await arrangeClassroom();
  const students = [];
  for (let i = 0; i < n; i++) {
    const s = await room.addStudent(`Student ${String.fromCharCode(65 + i)}`);
    const pkg = await room.activePackage(s.enrollment.id);
    students.push({ ...s, pkg });
  }
  const session = await room.session(-(opts.minutesAgo ?? 120), opts.duration ?? 60);
  return { ...room, makeSession: room.session, students, session };
}

const attendedAll = (room: { students: { enrollment: { id: string } }[] }) => room.students.map((s) => ({ enrollmentId: s.enrollment.id, status: 'ATTENDED' }));

describe('roster materialization', () => {
  it('creates one UNMARKED row per active member, idempotently', async () => {
    const room = await startedClass(3);
    const first = await api().get(`/api/v1/class-sessions/${room.session.id}/attendance`).set(room.teacher.auth);
    expect(first.status).toBe(200);
    expect(first.body.data.rows).toHaveLength(3);
    expect(first.body.data.rows.every((r: { status: string }) => r.status === 'UNMARKED')).toBe(true);
    await api().get(`/api/v1/class-sessions/${room.session.id}/attendance`).set(room.admin.auth);
    await materializeUpcomingRosters();
    expect(await rowsOf(room.session.id)).toHaveLength(3);
  });

  it('excludes students whose membership did not cover the session start, and prunes unmarked rows of removed students', async () => {
    const room = await startedClass(2);
    await api().get(`/api/v1/class-sessions/${room.session.id}/attendance`).set(room.admin.auth);
    // Student B's membership turns out to have started after the class.
    await prisma.batchMembership.updateMany({ where: { enrollmentId: room.students[1]!.enrollment.id }, data: { startAt: new Date() } });
    const res = await api().get(`/api/v1/class-sessions/${room.session.id}/attendance`).set(room.admin.auth);
    expect(res.body.data.rows.map((r: { studentName: string }) => r.studentName)).toEqual(['Student A']);
  });

  it('uses the explicit roster for make-up sessions', async () => {
    const room = await startedClass(2);
    const start = new Date(Date.now() - 60 * 60_000);
    const makeUp = await prisma.classSession.create({
      data: {
        batchId: room.batch.id,
        sessionType: 'MAKE_UP',
        scheduledStartAt: start,
        scheduledEndAt: new Date(start.getTime() + 3_600_000),
        durationMinutes: 60,
        scheduledTeacherProfileId: room.teacher.teacherProfileId,
        actualTeacherProfileId: room.teacher.teacherProfileId,
        timezone: 'Asia/Kolkata',
        rosterEntries: { create: [{ enrollmentId: room.students[1]!.enrollment.id, addedByUserId: room.admin.user.id }] },
      },
    });
    const res = await api().get(`/api/v1/class-sessions/${makeUp.id}/attendance`).set(room.admin.auth);
    expect(res.body.data.rows.map((r: { studentName: string }) => r.studentName)).toEqual(['Student B']);
  });
});

describe('draft marking', () => {
  it('lets the conducting teacher mark drafts (no units move) and blocks other teachers and students', async () => {
    const room = await startedClass(2);
    const res = await mark(room.teacher.auth, room.session.id, [
      { enrollmentId: room.students[0]!.enrollment.id, status: 'ATTENDED', notes: 'Great footwork' },
      { enrollmentId: room.students[1]!.enrollment.id, status: 'NO_SHOW' },
    ]);
    expect(res.status).toBe(200);
    expect(res.body.data.counts).toMatchObject({ ATTENDED: 1, NO_SHOW: 1 });
    expect(await ledgerBalance(room.students[0]!.pkg.id)).toBe(8);

    const other = await qualifiedTeacher(['SUB_TEACHER'], room.skill.id);
    expect((await mark(other.auth, room.session.id, attendedAll(room))).status).toBe(403);
    const main = await createAndLogin({ roles: ['MAIN_TEACHER'] });
    expect((await mark(main.auth, room.session.id, attendedAll(room))).status).toBe(403);
    expect((await mark(room.students[0]!.auth, room.session.id, attendedAll(room))).status).toBe(403);
  });

  it('a substitute (actual teacher) may mark; the original teacher then may not', async () => {
    const room = await startedClass(1);
    const sub = await qualifiedTeacher(['SUB_TEACHER'], room.skill.id);
    await prisma.classSession.update({ where: { id: room.session.id }, data: { actualTeacherProfileId: sub.teacherProfileId } });
    expect((await mark(sub.auth, room.session.id, attendedAll(room))).status).toBe(200);
    expect((await mark(room.teacher.auth, room.session.id, attendedAll(room))).status).toBe(403);
  });

  it('allows Attended / No Show only after the class starts; cancellations may be recorded in advance', async () => {
    const room = await arrangeClassroom();
    const s = await room.addStudent();
    const future = await room.session(24 * 60);
    expect((await mark(room.teacher.auth, future.id, [{ enrollmentId: s.enrollment.id, status: 'ATTENDED' }])).status).toBe(400);
    const cancel = await mark(room.teacher.auth, future.id, [{ enrollmentId: s.enrollment.id, status: 'STUDENT_CANCELLED', cancellationReason: 'Exam' }]);
    expect(cancel.status).toBe(200);
    expect(cancel.body.data.rows[0]).toMatchObject({ status: 'STUDENT_CANCELLED', cancellationReason: 'Exam' });
    expect(cancel.body.data.rows[0].notifiedAt).toBeTruthy();
  });

  it('bulk "mark all" fills only the unmarked students', async () => {
    const room = await startedClass(3);
    await mark(room.teacher.auth, room.session.id, [{ enrollmentId: room.students[0]!.enrollment.id, status: 'NO_SHOW' }]);
    const res = await api().post(`/api/v1/class-sessions/${room.session.id}/attendance/mark-all`).set(room.teacher.auth).send({ status: 'ATTENDED' });
    expect(res.status).toBe(200);
    expect(res.body.data.counts).toMatchObject({ NO_SHOW: 1, ATTENDED: 2, UNMARKED: 0 });
  });
});

describe('finalization', () => {
  it('is Admin-only, consumes units per the policy, completes the session and stores the policy snapshot', async () => {
    const room = await startedClass(4, { minutesAgo: 30 * 60 });
    const [a, b, c, d] = room.students;
    // C cancelled 2 days ahead (on time → free), D cancelled 1 hour before (late → charged).
    const startedAt = room.session.scheduledStartAt.getTime();
    await mark(room.admin.auth, room.session.id, [
      { enrollmentId: a!.enrollment.id, status: 'ATTENDED' },
      { enrollmentId: b!.enrollment.id, status: 'TEACHER_CANCELLED' },
      { enrollmentId: c!.enrollment.id, status: 'STUDENT_CANCELLED', notifiedAt: new Date(startedAt - 48 * 3_600_000).toISOString() },
      { enrollmentId: d!.enrollment.id, status: 'STUDENT_CANCELLED', notifiedAt: new Date(startedAt - 3_600_000).toISOString() },
    ]);
    expect((await finalize(room.teacher.auth, room.session.id)).status).toBe(403);

    const preview = await api().post(`/api/v1/class-sessions/${room.session.id}/attendance/finalize/preview`).set(room.admin.auth).send({});
    expect(preview.body.data).toMatchObject({ canFinalize: true, totalUnits: 2 });
    expect(await prisma.unitLedgerEntry.count({ where: { entryType: 'CONSUMPTION' } })).toBe(0);

    const res = await finalize(room.admin.auth, room.session.id);
    expect(res.status).toBe(200);
    expect(res.body.data.finalized).toBe(true);
    expect([await ledgerBalance(a!.pkg.id), await ledgerBalance(b!.pkg.id), await ledgerBalance(c!.pkg.id), await ledgerBalance(d!.pkg.id)]).toEqual([7, 8, 8, 7]);
    const rows = await rowsOf(room.session.id);
    const byEnrollment = new Map(rows.map((r) => [r.enrollmentId, r]));
    expect(byEnrollment.get(c!.enrollment.id)).toMatchObject({ cancellationTiming: 'ON_TIME', chargeUnits: 0, chargedPackageId: null });
    expect(byEnrollment.get(d!.enrollment.id)).toMatchObject({ cancellationTiming: 'LATE', chargeUnits: 1, chargedPackageId: d!.pkg.id });
    expect(byEnrollment.get(a!.enrollment.id)!.policySnapshot).toMatchObject({ attendancePolicy: { cancellationNoticeHours: 24 }, sessionUnits: 1 });
    const session = await prisma.classSession.findUniqueOrThrow({ where: { id: room.session.id } });
    expect(session.status).toBe('COMPLETED');
    expect(session.attendanceFinalizedAt).toBeTruthy();

    const again = await finalize(room.admin.auth, room.session.id);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ATTENDANCE_FINALIZED');
    expect(await prisma.unitLedgerEntry.count({ where: { entryType: 'CONSUMPTION' } })).toBe(2);
    // Drafts can no longer change.
    expect((await mark(room.admin.auth, room.session.id, attendedAll(room))).status).toBe(409);
  });

  it('charges 2 units for a 120-minute class and charges No Show per policy', async () => {
    const room = await startedClass(2, { duration: 120 });
    await mark(room.teacher.auth, room.session.id, [
      { enrollmentId: room.students[0]!.enrollment.id, status: 'ATTENDED' },
      { enrollmentId: room.students[1]!.enrollment.id, status: 'NO_SHOW' },
    ]);
    expect((await finalize(room.admin.auth, room.session.id)).status).toBe(200);
    expect(await ledgerBalance(room.students[0]!.pkg.id)).toBe(6);
    expect(await ledgerBalance(room.students[1]!.pkg.id)).toBe(6);
  });

  it('applies a changed attendance policy only to sessions finalized afterwards', async () => {
    const room = await startedClass(1);
    await api().patch('/api/v1/settings/attendance-policy').set(room.admin.auth).send({ value: { chargeNoShow: false }, reason: 'Goodwill month' });
    await mark(room.teacher.auth, room.session.id, [{ enrollmentId: room.students[0]!.enrollment.id, status: 'NO_SHOW' }]);
    await finalize(room.admin.auth, room.session.id);
    expect(await ledgerBalance(room.students[0]!.pkg.id)).toBe(8);
    const [row] = await rowsOf(room.session.id);
    expect(row!.policySnapshot).toMatchObject({ attendancePolicy: { chargeNoShow: false } });
  });

  it('lets Admin override the charge with a reason', async () => {
    const room = await startedClass(1);
    await mark(room.teacher.auth, room.session.id, attendedAll(room));
    const [row] = await rowsOf(room.session.id);
    const noReason = await finalize(room.admin.auth, room.session.id, [{ attendanceId: row!.id, chargeUnits: 0 }]);
    expect(noReason.status).toBe(400);
    const res = await finalize(room.admin.auth, room.session.id, [{ attendanceId: row!.id, chargeUnits: 0, reason: 'Connection dropped for most of class' }]);
    expect(res.status).toBe(200);
    expect(await ledgerBalance(room.students[0]!.pkg.id)).toBe(8);
    expect((await rowsOf(room.session.id))[0]).toMatchObject({ policyChargeUnits: 1, chargeUnits: 0, overrideReason: 'Connection dropped for most of class' });
  });

  it('is all-or-nothing: one failing record aborts everything and every failure is reported', async () => {
    const room = await startedClass(3);
    await mark(room.teacher.auth, room.session.id, [{ enrollmentId: room.students[0]!.enrollment.id, status: 'ATTENDED' }]);
    // Student C's package expired yesterday, but the expiry job has not run (status still ACTIVE).
    await prisma.package.update({ where: { id: room.students[2]!.pkg.id }, data: { expiryDate: new Date(`${istDate(-1)}T00:00:00Z`) } });
    await mark(room.teacher.auth, room.session.id, [{ enrollmentId: room.students[2]!.enrollment.id, status: 'ATTENDED' }]);

    const res = await finalize(room.admin.auth, room.session.id);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('FINALIZATION_FAILED');
    const failures = res.body.error.details as { studentName: string; code: string }[];
    expect(failures.map((f) => [f.studentName, f.code]).sort()).toEqual([
      ['Student B', 'UNMARKED'],
      ['Student C', 'NO_ELIGIBLE_PACKAGE'],
    ]);
    expect(await ledgerBalance(room.students[0]!.pkg.id)).toBe(8);
    expect((await rowsOf(room.session.id)).every((r) => r.finalizedAt === null)).toBe(true);
    expect((await prisma.classSession.findUniqueOrThrow({ where: { id: room.session.id } })).status).toBe('SCHEDULED');
  });

  it('rejects sessions outside the package window and packages without enough units', async () => {
    const room = await arrangeClassroom();
    const s = await room.addStudent();
    const pkg = await room.activePackage(s.enrollment.id, { startDate: istDate(0) });
    const beforeStart = await room.session(-3 * 24 * 60); // 3 days ago: before the package start
    await mark(room.admin.auth, beforeStart.id, [{ enrollmentId: s.enrollment.id, status: 'ATTENDED' }]);
    const r1 = await finalize(room.admin.auth, beforeStart.id);
    expect(r1.status).toBe(422);
    expect(r1.body.error.details[0].message).toMatch(/before the package start/);

    await api().post(`/api/v1/packages/${pkg.id}/adjust-units`).set(room.admin.auth).send({ unitsDelta: -7, reason: 'Leaves 1 unit' });
    const long = await room.session(-150, 120);
    await mark(room.admin.auth, long.id, [{ enrollmentId: s.enrollment.id, status: 'ATTENDED' }]);
    const r2 = await finalize(room.admin.auth, long.id);
    expect(r2.status).toBe(422);
    expect(r2.body.error.details[0].code).toBe('INSUFFICIENT_UNITS');
  });

  it('completes a package when its last unit is consumed', async () => {
    const room = await startedClass(1);
    await api().post(`/api/v1/packages/${room.students[0]!.pkg.id}/adjust-units`).set(room.admin.auth).send({ unitsDelta: -7, reason: 'One left' });
    await mark(room.teacher.auth, room.session.id, attendedAll(room));
    expect((await finalize(room.admin.auth, room.session.id)).status).toBe(200);
    expect(await prisma.package.findUniqueOrThrow({ where: { id: room.students[0]!.pkg.id } })).toMatchObject({ status: 'COMPLETED', openEnrollmentId: null });
  });

  it('cannot finalize a future, cancelled or rescheduled session; cancellation records 0-unit teacher cancellations', async () => {
    const room = await arrangeClassroom();
    const s = await room.addStudent();
    const pkg = await room.activePackage(s.enrollment.id);
    const future = await room.session(60);
    const res = await finalize(room.admin.auth, future.id);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SESSION_NOT_FINALIZABLE');

    const cancelled = await api().post(`/api/v1/class-sessions/${future.id}/cancel`).set(room.admin.auth).send({ reason: 'Teacher unwell' });
    expect(cancelled.status).toBe(200);
    const rows = await rowsOf(future.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'TEACHER_CANCELLED', chargeUnits: 0 });
    expect(rows[0]!.finalizedAt).toBeTruthy();
    expect((await finalize(room.admin.auth, future.id)).status).toBe(409);
    expect(await ledgerBalance(pkg.id)).toBe(8);
  });

  it('prevents duplicate finalization under concurrent requests', async () => {
    const room = await startedClass(2);
    await mark(room.teacher.auth, room.session.id, attendedAll(room));
    const results = await Promise.all([finalize(room.admin.auth, room.session.id), finalize(room.admin.auth, room.session.id), finalize(room.admin.auth, room.session.id)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(await prisma.unitLedgerEntry.count({ where: { entryType: 'CONSUMPTION' } })).toBe(2);
    expect(await ledgerBalance(room.students[0]!.pkg.id)).toBe(7);
  });

  it('prevents concurrent over-consumption of the same package across sessions', async () => {
    const room = await arrangeClassroom();
    const s = await room.addStudent();
    const pkg = await room.activePackage(s.enrollment.id);
    await api().post(`/api/v1/packages/${pkg.id}/adjust-units`).set(room.admin.auth).send({ unitsDelta: -7, reason: 'One left' });
    const one = await room.session(-180);
    const two = await room.session(-90);
    for (const sess of [one, two]) await mark(room.admin.auth, sess.id, [{ enrollmentId: s.enrollment.id, status: 'ATTENDED' }]);
    const results = await Promise.all([finalize(room.admin.auth, one.id), finalize(room.admin.auth, two.id)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 422]);
    expect(await ledgerBalance(pkg.id)).toBe(0);
  });
});

describe('corrections', () => {
  async function finalizedAttended(room: Started) {
    await mark(room.admin.auth, room.session.id, attendedAll(room));
    expect((await finalize(room.admin.auth, room.session.id)).status).toBe(200);
    return (await rowsOf(room.session.id))[0]!;
  }

  it('reverses a charge on the original package with an immutable correction record', async () => {
    const room = await startedClass(1);
    const row = await finalizedAttended(room);
    const pkgId = room.students[0]!.pkg.id;
    expect(await ledgerBalance(pkgId)).toBe(7);

    const noReason = await api().post(`/api/v1/attendance/${row.id}/corrections`).set(room.admin.auth).send({ status: 'TEACHER_CANCELLED' });
    expect(noReason.status).toBe(400);
    const preview = await api().post(`/api/v1/attendance/${row.id}/corrections/preview`).set(room.admin.auth).send({ status: 'TEACHER_CANCELLED', reason: 'Teacher left early' });
    expect(preview.body.data).toMatchObject({ ledger: { reversalUnits: 1, replacementUnits: 0 } });
    expect(await ledgerBalance(pkgId)).toBe(7);
    expect(await prisma.attendanceCorrection.count()).toBe(0);

    const res = await api().post(`/api/v1/attendance/${row.id}/corrections`).set(room.admin.auth).send({ status: 'TEACHER_CANCELLED', reason: 'Teacher left early' });
    expect(res.status).toBe(201);
    expect(await ledgerBalance(pkgId)).toBe(8);
    const reversal = await prisma.unitLedgerEntry.findFirstOrThrow({ where: { entryType: 'REVERSAL' } });
    expect(reversal).toMatchObject({ packageId: pkgId, unitsDelta: 1, attendanceId: row.id });
    expect(reversal.referenceEntryId).toBeTruthy();
    const correction = await prisma.attendanceCorrection.findFirstOrThrow();
    expect(correction).toMatchObject({ previousStatus: 'ATTENDED', newStatus: 'TEACHER_CANCELLED', previousChargeUnits: 1, newChargeUnits: 0, previousPackageId: pkgId, reversalEntryId: reversal.id });
    expect(await prisma.attendance.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ status: 'TEACHER_CANCELLED', chargeUnits: 0, version: 1 });
    await expect(prisma.attendanceCorrection.deleteMany({})).rejects.toThrow(/append-only/);

    // Correcting back charges again with a fresh idempotency key.
    const back = await api().post(`/api/v1/attendance/${row.id}/corrections`).set(room.admin.auth).send({ status: 'ATTENDED', reason: 'Teacher actually stayed' });
    expect(back.status).toBe(201);
    expect(await ledgerBalance(pkgId)).toBe(7);
    const detail = await api().get(`/api/v1/attendance/${row.id}`).set(room.admin.auth);
    expect(detail.body.data.corrections).toHaveLength(2);
    expect(detail.body.data.ledger.map((e: { entryType: string }) => e.entryType)).toEqual(['CONSUMPTION', 'REVERSAL', 'CONSUMPTION']);
  });

  it('never moves units to a newer package: the reversal stays on the original (completed) package', async () => {
    const room = await startedClass(1);
    const pkgId = room.students[0]!.pkg.id;
    await api().post(`/api/v1/packages/${pkgId}/adjust-units`).set(room.admin.auth).send({ unitsDelta: -7, reason: 'One left' });
    const row = await finalizedAttended(room);
    expect((await prisma.package.findUniqueOrThrow({ where: { id: pkgId } })).status).toBe('COMPLETED');
    const newer = await room.activePackage(room.students[0]!.enrollment.id);

    const res = await api().post(`/api/v1/attendance/${row.id}/corrections`).set(room.admin.auth).send({ status: 'TEACHER_CANCELLED', reason: 'Class did not happen' });
    expect(res.status).toBe(201);
    expect(await ledgerBalance(pkgId)).toBe(1);
    expect(await ledgerBalance(newer.id)).toBe(8);
    // The newer package holds the open slot, so the old one stays completed.
    expect((await prisma.package.findUniqueOrThrow({ where: { id: pkgId } })).status).toBe('COMPLETED');
    expect(res.body.data.packageEffects[0].effect).toMatch(/remains completed/);
  });

  it('charging a previously free record uses the currently eligible package', async () => {
    const room = await startedClass(1);
    await mark(room.admin.auth, room.session.id, [{ enrollmentId: room.students[0]!.enrollment.id, status: 'TEACHER_CANCELLED' }]);
    await finalize(room.admin.auth, room.session.id);
    const [row] = await rowsOf(room.session.id);
    const res = await api().post(`/api/v1/attendance/${row!.id}/corrections`).set(room.admin.auth).send({ status: 'ATTENDED', reason: 'Wrongly marked' });
    expect(res.status).toBe(201);
    expect(await ledgerBalance(room.students[0]!.pkg.id)).toBe(7);
  });

  it('only finalized records can be corrected, only by Admin', async () => {
    const room = await startedClass(1);
    await mark(room.teacher.auth, room.session.id, attendedAll(room));
    const [draft] = await rowsOf(room.session.id);
    expect((await api().post(`/api/v1/attendance/${draft!.id}/corrections`).set(room.admin.auth).send({ status: 'NO_SHOW', reason: 'x y z' })).status).toBe(409);
    await finalize(room.admin.auth, room.session.id);
    expect((await api().post(`/api/v1/attendance/${draft!.id}/corrections`).set(room.teacher.auth).send({ status: 'NO_SHOW', reason: 'x y z' })).status).toBe(403);
  });
});

describe('attendance visibility', () => {
  it('students see only their own row; teachers get eligibility but no package details', async () => {
    const room = await startedClass(2);
    const asStudent = await api().get(`/api/v1/class-sessions/${room.session.id}/attendance`).set(room.students[0]!.auth);
    expect(asStudent.status).toBe(200);
    // Students don't trigger roster materialization; the admin view does.
    await api().get(`/api/v1/class-sessions/${room.session.id}/attendance`).set(room.admin.auth);
    const again = await api().get(`/api/v1/class-sessions/${room.session.id}/attendance`).set(room.students[0]!.auth);
    expect(again.body.data.rows).toHaveLength(1);
    expect(again.body.data.rows[0]).not.toHaveProperty('notes');
    expect(again.body.data.canMark).toBe(false);

    const asTeacher = await api().get(`/api/v1/class-sessions/${room.session.id}/attendance`).set(room.teacher.auth);
    expect(asTeacher.body.data.rows[0].eligibility).toEqual({ eligible: true, reason: null });
    const asAdmin = await api().get(`/api/v1/class-sessions/${room.session.id}/attendance`).set(room.admin.auth);
    expect(asAdmin.body.data.rows[0].eligibility.package).toMatchObject({ unitsRemaining: 8 });

    const outsider = await createAndLogin({ roles: ['STUDENT'] });
    expect((await api().get(`/api/v1/class-sessions/${room.session.id}/attendance`).set(outsider.auth)).status).toBe(403);
  });

  it('lists pending sessions and a dashboard summary, and a student attendance history', async () => {
    const room = await startedClass(1, { minutesAgo: 3 * 24 * 60 });
    const recent = await room.makeSession(-120);
    const pending = await api().get('/api/v1/attendance/pending-sessions').set(room.admin.auth);
    expect(pending.body.data.map((s: { id: string; overdue: boolean }) => [s.id, s.overdue])).toEqual([
      [room.session.id, true],
      [recent.id, false],
    ]);
    const summary = await api().get('/api/v1/attendance/summary').set(room.admin.auth);
    expect(summary.body.data).toMatchObject({ pendingSessions: 2, overdueSessions: 1 });
    const teacherPending = await api().get('/api/v1/attendance/pending-sessions').set(room.teacher.auth);
    expect(teacherPending.body.meta.total).toBe(2);

    await mark(room.admin.auth, room.session.id, attendedAll(room));
    await finalize(room.admin.auth, room.session.id);
    const s = room.students[0]!;
    const history = await api().get(`/api/v1/students/${s.studentProfileId}/attendance`).set(s.auth);
    expect(history.status).toBe(200);
    expect(history.body.data[0]).toMatchObject({ status: 'ATTENDED', chargeUnits: 1, finalized: true });
    expect(history.body.data[0]).not.toHaveProperty('chargedPackage');
    const other = await createAndLogin({ roles: ['STUDENT'] });
    expect((await api().get(`/api/v1/students/${s.studentProfileId}/attendance`).set(other.auth)).status).toBe(403);
  });

  it('rescheduling discards draft attendance of the original session', async () => {
    const room = await arrangeClassroom();
    const s = await room.addStudent();
    const future = await room.session(2 * 24 * 60);
    await mark(room.admin.auth, future.id, [{ enrollmentId: s.enrollment.id, status: 'STUDENT_CANCELLED' }]);
    const res = await api().post(`/api/v1/class-sessions/${future.id}/reschedule`).set(room.admin.auth).send({ date: istDate(5), startTime: '18:00', reason: 'Hall unavailable' });
    expect(res.status).toBe(201);
    expect(await rowsOf(future.id)).toHaveLength(0);
  });
});

describe('additional invariants', () => {
  it('rejects unsupported class durations (90 min) in the policy and in the database', async () => {
    expect(() => unitsForDuration({ unitsByDuration: { '60': 1, '120': 2 }, defaultUnits: 8, defaultValidityDays: 28 }, 90)).toThrow(/not supported/);
    const room = await startedClass(1);
    await expect(room.makeSession(-60, 90 as 60)).rejects.toThrow(/class_sessions_duration_chk/);
    // A package whose snapshotted policy has no rule for 120 minutes cannot pay for a 120-minute class.
    const long = await room.makeSession(-200, 120);
    await prisma.$executeRaw`UPDATE packages SET policy_snapshot = jsonb_set(policy_snapshot, '{unitsByDuration}', '{"60": 1}'::jsonb) WHERE id = ${room.students[0]!.pkg.id}::uuid`;
    await mark(room.admin.auth, long.id, attendedAll(room));
    const res = await finalize(room.admin.auth, long.id);
    expect(res.status).toBe(422);
    expect(res.body.error.details[0].code).toBe('UNSUPPORTED_DURATION');
  });

  it('prevents duplicate attendance rows for the same session and enrollment', async () => {
    const room = await startedClass(1);
    await api().get(`/api/v1/class-sessions/${room.session.id}/attendance`).set(room.admin.auth);
    await expect(prisma.attendance.create({ data: { classSessionId: room.session.id, enrollmentId: room.students[0]!.enrollment.id } })).rejects.toThrow();
    expect(await rowsOf(room.session.id)).toHaveLength(1);
  });

  it('a pending package provides no usable units', async () => {
    const room = await arrangeClassroom();
    const s = await room.addStudent();
    const created = await api().post('/api/v1/packages').set(room.admin.auth).send({ enrollmentId: s.enrollment.id, amountDue: '100' });
    expect(created.body.data.unitsRemaining).toBe(0);
    const session = await room.session(-120);
    await mark(room.admin.auth, session.id, [{ enrollmentId: s.enrollment.id, status: 'ATTENDED' }]);
    const res = await finalize(room.admin.auth, session.id);
    expect(res.status).toBe(422);
    expect(res.body.error.details[0]).toMatchObject({ code: 'NO_ELIGIBLE_PACKAGE' });
    expect(res.body.error.details[0].message).toMatch(/pending/);
  });

  it('corrections leave the original ledger entries untouched', async () => {
    const room = await startedClass(1);
    await mark(room.admin.auth, room.session.id, attendedAll(room));
    await finalize(room.admin.auth, room.session.id);
    const before = await prisma.unitLedgerEntry.findMany({ orderBy: { createdAt: 'asc' } });
    const [row] = await rowsOf(room.session.id);
    await api().post(`/api/v1/attendance/${row!.id}/corrections`).set(room.admin.auth).send({ status: 'NO_SHOW', chargeUnits: 0, reason: 'Excused by Admin' });
    const after = await prisma.unitLedgerEntry.findMany({ orderBy: { createdAt: 'asc' } });
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.slice(before.length).map((e) => [e.entryType, e.unitsDelta])).toEqual([['REVERSAL', 1]]);
    expect(await prisma.attendance.findUniqueOrThrow({ where: { id: row!.id } })).toMatchObject({ status: 'NO_SHOW', chargeUnits: 0, policyChargeUnits: 1, overrideReason: 'Excused by Admin' });
  });

  it('payments and refunds never modify attendance history', async () => {
    const room = await startedClass(1);
    await mark(room.admin.auth, room.session.id, attendedAll(room));
    await finalize(room.admin.auth, room.session.id);
    const before = await rowsOf(room.session.id);
    const pay = await api().post('/api/v1/payments').set(room.admin.auth).send({ packageId: room.students[0]!.pkg.id, amount: '4000', paymentMethod: 'CASH', paymentDate: istDate(0) });
    await api().post(`/api/v1/payments/${pay.body.data.paymentId}/refunds`).set(room.admin.auth).send({ amount: '4000', reason: 'Family relocating', refundDate: istDate(0) });
    expect(await rowsOf(room.session.id)).toEqual(before);
    expect(await ledgerBalance(room.students[0]!.pkg.id)).toBe(7);
  });
});
