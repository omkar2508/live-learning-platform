import { randomInt } from 'node:crypto';
import { GuardianRelationship, UserStatus, type Role } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { mailer, MemoryMailer } from '../src/common/mail/mailer.js';
import { prisma } from '../src/database/prisma.js';
import { hashPassword } from '../src/modules/auth/password.service.js';

export const app = createApp();
export const api = () => request(app);

export const DEFAULT_PASSWORD = 'Str0ngPassw0rd!';

export function outbox() {
  if (!(mailer instanceof MemoryMailer)) throw new Error('Tests must run with MAIL_TRANSPORT=memory');
  return mailer.outbox;
}

export async function resetDatabase() {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE attendance_corrections, unit_ledger_entries, attendance, receipts, receipt_sequences, refunds, payment_adjustments, payments, package_expiry_changes, packages, system_settings, session_roster_entries, session_teacher_changes, class_sessions, batch_schedules, batch_substitutes, batch_memberships, batches, demo_evaluations, demo_bookings, demo_slots, lead_interactions, lead_status_changes, leads, lead_sources, teacher_recommendations, teacher_assignments, teacher_skills, enrollment_status_changes, enrollments, identity_documents, skills, audit_logs, password_reset_tokens, auth_sessions, emergency_contacts, guardians, student_profiles, teacher_profiles, admin_profiles, users, stored_files CASCADE',
  );
}

/** Random, valid Indian mobile number in E.164 form. */
export function randomPhone() {
  return `+919${String(randomInt(100_000_000, 999_999_999))}`;
}

interface TestUserOptions {
  roles: Role[];
  password?: string;
  status?: UserStatus;
  phone?: string;
  email?: string | null;
  emailVerified?: boolean;
  mustChangePassword?: boolean;
  fullName?: string;
}

/** Inserts a user directly (bypassing the API) for test arrangement. */
export async function createTestUser(options: TestUserOptions) {
  const password = options.password ?? DEFAULT_PASSWORD;
  const phone = options.phone ?? randomPhone();
  const has = (r: Role) => options.roles.includes(r);

  const user = await prisma.user.create({
    data: {
      fullName: options.fullName ?? `Test ${options.roles.join('/')}`,
      phone,
      email: options.email ?? null,
      emailVerifiedAt: options.email && options.emailVerified ? new Date() : null,
      passwordHash: await hashPassword(password),
      status: options.status ?? UserStatus.ACTIVE,
      mustChangePassword: options.mustChangePassword ?? false,
      ...(has('ADMIN') ? { adminProfile: { create: {} } } : {}),
      ...(has('MAIN_TEACHER') || has('SUB_TEACHER')
        ? { teacherProfile: { create: { isMainTeacher: has('MAIN_TEACHER') } } }
        : {}),
      ...(has('STUDENT')
        ? {
            studentProfile: {
              create: {
                dateOfBirth: new Date('2000-01-01T00:00:00Z'),
                emergencyContacts: { create: [{ name: 'Emergency Person', relationship: 'Parent', phone: randomPhone() }] },
              },
            },
          }
        : {}),
    },
  });
  return { user, phone, password };
}

/** Logs in through the API and returns the bearer token and refresh cookie. */
export async function login(phone: string, password = DEFAULT_PASSWORD) {
  const res = await api().post('/api/v1/auth/login').send({ phone, password });
  if (res.status !== 200) throw new Error(`Login failed (${res.status}): ${JSON.stringify(res.body)}`);
  return {
    accessToken: res.body.data.accessToken as string,
    cookie: refreshCookieFrom(res.headers['set-cookie']),
    body: res.body,
  };
}

export async function createAndLogin(options: TestUserOptions) {
  const created = await createTestUser(options);
  const session = await login(created.phone, created.password);
  return { ...created, ...session, auth: { Authorization: `Bearer ${session.accessToken}` } };
}

export function refreshCookieFrom(setCookie: string | string[] | undefined): string {
  const cookies = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const match = cookies.find((c) => c.startsWith('llp_rt='));
  if (!match) throw new Error('No refresh cookie set');
  return match.split(';')[0]!;
}

export function studentPayload(overrides: { phone?: string; dateOfBirth?: string; guardians?: unknown[] } = {}) {
  return {
    fullName: 'New Student',
    phone: overrides.phone ?? randomPhone(),
    roles: ['STUDENT'],
    studentProfile: {
      dateOfBirth: overrides.dateOfBirth ?? '2001-04-12',
      guardians: overrides.guardians ?? [],
      emergencyContacts: [{ name: 'Contact Person', relationship: 'Sibling', phone: randomPhone() }],
    },
  };
}

export const sampleGuardian = () => ({
  name: 'Guardian Person',
  relationship: GuardianRelationship.MOTHER,
  phone: randomPhone(),
  consent: { consentGiven: true, method: 'IN_PERSON' },
});

// ---------------------------------------------------------------------------
// Module 2 & 3 factories
// ---------------------------------------------------------------------------

export async function createSkill(name = `Skill ${randomInt(1_000_000)}`, status: 'ACTIVE' | 'INACTIVE' = 'ACTIVE') {
  return prisma.skill.create({ data: { name, slug: name.toLowerCase().replace(/\s+/g, '-'), status } });
}

export async function studentProfileIdOf(userId: string) {
  return (await prisma.studentProfile.findUniqueOrThrow({ where: { userId } })).id;
}

export async function teacherProfileIdOf(userId: string) {
  return (await prisma.teacherProfile.findUniqueOrThrow({ where: { userId } })).id;
}

/** Inserts a qualification directly (test arrangement). */
export async function qualify(teacherProfileId: string, skillId: string) {
  return prisma.teacherSkill.create({ data: { teacherProfileId, skillId } });
}

export async function enroll(studentProfileId: string, skillId: string) {
  return prisma.enrollment.create({ data: { studentProfileId, skillId } });
}

/** A minimal, valid PDF / PNG for upload tests (validated by magic bytes). */
export const SAMPLE_PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
export const SAMPLE_PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(32, 1),
]);

// ---------------------------------------------------------------------------
// Module 4 & 5 factories
// ---------------------------------------------------------------------------

export async function createLeadSource(name = `Source ${randomInt(1_000_000)}`) {
  return prisma.leadSource.create({ data: { name, slug: name.toLowerCase().replace(/\s+/g, '-') } });
}

/** A teacher (logged in) qualified for the given skill. */
export async function qualifiedTeacher(roles: Role[], skillId: string, fullName?: string) {
  const t = await createAndLogin({ roles, ...(fullName ? { fullName } : {}) });
  const teacherProfileId = await teacherProfileIdOf(t.user.id);
  await qualify(teacherProfileId, skillId);
  return { ...t, teacherProfileId };
}

/** Inserts a lead directly (bypassing the API). */
export async function insertLead(opts: { skillId: string; sourceId: string; createdBy: string; status?: 'NEW' | 'CONTACTED' | 'DEMO_DONE'; phone?: string }) {
  return prisma.lead.create({
    data: {
      fullName: 'Lead Person',
      phone: opts.phone ?? randomPhone(),
      interestedSkillId: opts.skillId,
      sourceId: opts.sourceId,
      status: opts.status ?? 'NEW',
      createdByUserId: opts.createdBy,
    },
  });
}

/** Inserts a demo slot directly; `minutesFromNow` may be negative (a past demo, for evaluations). */
export async function insertDemoSlot(opts: { skillId: string; mainTeacherProfileId: string; createdBy: string; minutesFromNow: number; capacity?: number; mode?: 'ONE_TO_ONE' | 'GROUP' }) {
  return prisma.demoSlot.create({
    data: {
      skillId: opts.skillId,
      mainTeacherProfileId: opts.mainTeacherProfileId,
      scheduledStartAt: new Date(Date.now() + opts.minutesFromNow * 60_000),
      durationMinutes: 60,
      capacity: opts.capacity ?? 1,
      mode: opts.mode ?? 'ONE_TO_ONE',
      timezone: 'Asia/Kolkata',
      createdByUserId: opts.createdBy,
    },
  });
}

/** Inserts a BOOKED booking directly (e.g. into a past slot) and marks the lead DEMO_BOOKED. */
export async function insertBooking(leadId: string, demoSlotId: string, bookedBy: string) {
  await prisma.lead.update({ where: { id: leadId }, data: { status: 'DEMO_BOOKED' } });
  return prisma.demoBooking.create({ data: { leadId, demoSlotId, bookedByUserId: bookedBy, activeKey: `${demoSlotId}:${leadId}` } });
}

/** "YYYY-MM-DD" in Asia/Kolkata, `days` from today. */
export function istDate(days: number) {
  const d = new Date(Date.now() + 5.5 * 3_600_000 + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/** ISO weekday (1=Mon … 7=Sun) of an IST calendar date. */
export function weekdayOf(date: string) {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

// ---------------------------------------------------------------------------
// Module 6 & 7 factories
// ---------------------------------------------------------------------------

type LoggedIn = Awaited<ReturnType<typeof createAndLogin>>;

/**
 * An ACTIVE batch (started 30 days ago) with a qualified primary teacher. Students join with
 * a membership that began 30 days ago; sessions are inserted directly so they can be in the past.
 */
export async function arrangeClassroom(opts: { admin?: LoggedIn } = {}) {
  const admin = opts.admin ?? (await createAndLogin({ roles: ['ADMIN'] }));
  const skill = await createSkill(`Bharatanatyam ${randomInt(1_000_000)}`);
  const teacher = await qualifiedTeacher(['SUB_TEACHER'], skill.id, 'Class Teacher');
  const batch = await prisma.batch.create({
    data: { name: 'Evening Batch', skillId: skill.id, primaryTeacherProfileId: teacher.teacherProfileId, startDate: new Date(`${istDate(-30)}T00:00:00Z`), endDate: new Date(`${istDate(60)}T00:00:00Z`), status: 'ACTIVE', createdByUserId: admin.user.id },
  });

  async function addStudent(fullName = `Student ${randomInt(1_000_000)}`) {
    const s = await createAndLogin({ roles: ['STUDENT'], fullName });
    const studentProfileId = await studentProfileIdOf(s.user.id);
    const enrollment = await enroll(studentProfileId, skill.id);
    await prisma.batchMembership.create({
      data: { enrollmentId: enrollment.id, batchId: batch.id, startAt: new Date(Date.now() - 30 * 86_400_000), assignedByUserId: admin.user.id, openEnrollmentId: enrollment.id },
    });
    return { ...s, studentProfileId, enrollment };
  }

  /** A REGULAR session starting `minutesFromNow` from now (negative = already started). */
  async function session(minutesFromNow: number, durationMinutes: 60 | 120 = 60) {
    const start = new Date(Date.now() + minutesFromNow * 60_000);
    return prisma.classSession.create({
      data: {
        batchId: batch.id,
        scheduledStartAt: start,
        scheduledEndAt: new Date(start.getTime() + durationMinutes * 60_000),
        durationMinutes,
        scheduledTeacherProfileId: teacher.teacherProfileId,
        actualTeacherProfileId: teacher.teacherProfileId,
        timezone: 'Asia/Kolkata',
        createdByUserId: admin.user.id,
      },
    });
  }

  /** Creates and activates a package through the API (fully paid unless `unpaid`). */
  async function activePackage(enrollmentId: string, o: { units?: number; startDate?: string; amountDue?: string } = {}) {
    const created = await api().post('/api/v1/packages').set(admin.auth).send({ enrollmentId, amountDue: o.amountDue ?? '4000', ...(o.units ? { unitsTotal: o.units } : {}) });
    if (created.status !== 201) throw new Error(`create package failed: ${JSON.stringify(created.body)}`);
    const id = created.body.data.id as string;
    const activated = await api().post(`/api/v1/packages/${id}/activate`).set(admin.auth).send({ startDate: o.startDate ?? istDate(-3), reason: 'Test activation without payment' });
    if (activated.status !== 200) throw new Error(`activate failed: ${JSON.stringify(activated.body)}`);
    return activated.body.data as { id: string; unitsRemaining: number; expiryDate: string };
  }

  return { admin, skill, teacher, batch, addStudent, session, activePackage };
}

export async function ledgerBalance(packageId: string) {
  const agg = await prisma.unitLedgerEntry.aggregate({ where: { packageId }, _sum: { unitsDelta: true } });
  return agg._sum.unitsDelta ?? 0;
}
